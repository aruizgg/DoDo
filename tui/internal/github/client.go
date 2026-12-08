package github

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/obsidian-manager/tui/internal/config"
	"github.com/obsidian-manager/tui/internal/markdown"
)

var (
	ErrConflict    = errors.New("github conflict: file was modified remotely")
	ErrNotFound    = errors.New("file not found in repository")
	ErrNotModified = errors.New("file not modified")
)

// RemoteFile represents the fetched file content and its Git blob SHA.
type RemoteFile struct {
	Content string
	SHA     string
	Path    string
	ETag    string
}

// DirEntry represents a single entry returned by the GitHub Contents API for a directory.
type DirEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	SHA  string `json:"sha"`
	Type string `json:"type"`
}

// Client talks directly to the GitHub Contents API using a Fine-Grained PAT.
type Client struct {
	cfg        config.Config
	httpClient *http.Client
	baseURL    string
}

// NewClient constructs a GitHub API client from the loaded configuration.
func NewClient(cfg config.Config) *Client {
	return &Client{
		cfg: cfg,
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
		baseURL: "https://api.github.com",
	}
}

func (c *Client) contentsURLFor(filePath string) string {
	segments := strings.Split(strings.TrimPrefix(filePath, "/"), "/")
	for i, s := range segments {
		segments[i] = url.PathEscape(s)
	}
	escapedPath := strings.Join(segments, "/")
	return fmt.Sprintf(
		"%s/repos/%s/%s/contents/%s",
		c.baseURL,
		url.PathEscape(c.cfg.Owner),
		url.PathEscape(c.cfg.Repo),
		escapedPath,
	)
}

type contentsGetResponse struct {
	Content  string `json:"content"`
	Encoding string `json:"encoding"`
	SHA      string `json:"sha"`
	Path     string `json:"path"`
}

type contentsPutRequest struct {
	Message string `json:"message"`
	Content string `json:"content"`
	SHA     string `json:"sha,omitempty"`
	Branch  string `json:"branch,omitempty"`
}

type contentsPutResponse struct {
	Content struct {
		SHA  string `json:"sha"`
		Path string `json:"path"`
	} `json:"content"`
}

// FetchFile retrieves a file using optional conditional GET (If-None-Match).
func (c *Client) FetchFile(ctx context.Context, filePath, etag string) (RemoteFile, error) {
	reqURL := c.contentsURLFor(filePath)
	if c.cfg.Branch != "" {
		reqURL += "?ref=" + url.QueryEscape(c.cfg.Branch)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return RemoteFile{}, err
	}
	c.setHeaders(req)
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return RemoteFile{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return RemoteFile{}, ErrNotModified
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return RemoteFile{}, err
	}

	if resp.StatusCode == http.StatusNotFound {
		return RemoteFile{}, ErrNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return RemoteFile{}, fmt.Errorf("github GET %s (%d): %s", filePath, resp.StatusCode, extractErrorMessage(body))
	}

	var parsed contentsGetResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return RemoteFile{}, err
	}

	cleanB64 := strings.ReplaceAll(parsed.Content, "\n", "")
	decoded, err := base64.StdEncoding.DecodeString(cleanB64)
	if err != nil {
		return RemoteFile{}, fmt.Errorf("decode base64 content: %w", err)
	}

	return RemoteFile{
		Content: string(decoded),
		SHA:     parsed.SHA,
		Path:    parsed.Path,
		ETag:    resp.Header.Get("ETag"),
	}, nil
}

// ListDirectory lists entries in a repository directory using optional conditional GET (If-None-Match).
// Returns ErrNotModified on HTTP 304 and ErrNotFound on HTTP 404.
func (c *Client) ListDirectory(ctx context.Context, dirPath, etag string) ([]DirEntry, string, error) {
	reqURL := c.contentsURLFor(dirPath)
	if c.cfg.Branch != "" {
		reqURL += "?ref=" + url.QueryEscape(c.cfg.Branch)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, "", err
	}
	c.setHeaders(req)
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return nil, "", ErrNotModified
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, "", err
	}

	if resp.StatusCode == http.StatusNotFound {
		return nil, "", ErrNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("github GET dir %s (%d): %s", dirPath, resp.StatusCode, extractErrorMessage(body))
	}

	var entries []DirEntry
	if err := json.Unmarshal(body, &entries); err != nil {
		return nil, "", fmt.Errorf("decode directory listing %s: %w", dirPath, err)
	}
	return entries, resp.Header.Get("ETag"), nil
}

// UpsertFile creates (if sha == "") or updates a file using optimistic locking.
func (c *Client) UpsertFile(ctx context.Context, filePath, content, sha, message string) (string, error) {
	payload := contentsPutRequest{
		Message: message,
		Content: base64.StdEncoding.EncodeToString([]byte(content)),
		SHA:     sha,
		Branch:  c.cfg.Branch,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.contentsURLFor(filePath), bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	c.setHeaders(req)
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}

	if resp.StatusCode == http.StatusConflict || resp.StatusCode == http.StatusUnprocessableEntity {
		return "", ErrConflict
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("github PUT %s (%d): %s", filePath, resp.StatusCode, extractErrorMessage(body))
	}

	var parsed contentsPutResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", err
	}
	return parsed.Content.SHA, nil
}

// DeleteFile removes a file from GitHub using its blob SHA.
func (c *Client) DeleteFile(ctx context.Context, filePath, sha, message string) error {
	payload := struct {
		Message string `json:"message"`
		SHA     string `json:"sha"`
		Branch  string `json:"branch,omitempty"`
	}{
		Message: message,
		SHA:     sha,
		Branch:  c.cfg.Branch,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, c.contentsURLFor(filePath), bytes.NewReader(raw))
	if err != nil {
		return err
	}
	c.setHeaders(req)
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}

	if resp.StatusCode == http.StatusNotFound {
		return nil
	}
	if resp.StatusCode == http.StatusConflict || resp.StatusCode == http.StatusUnprocessableEntity {
		return ErrConflict
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("github DELETE %s (%d): %s", filePath, resp.StatusCode, extractErrorMessage(body))
	}
	return nil
}

// SyncFileOps applies atomic task operations against any file path with automatic 409 rebase.
func (c *Client) SyncFileOps(ctx context.Context, filePath, baseContent, baseSHA string, ops []markdown.Op, commitMsg, defaultTemplate string) (RemoteFile, error) {
	if len(ops) == 0 {
		return RemoteFile{Content: baseContent, SHA: baseSHA, Path: filePath}, nil
	}

	currentContent := baseContent
	currentSHA := baseSHA

	const maxAttempts = 4
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 || currentSHA == "" {
			latest, err := c.FetchFile(ctx, filePath, "")
			if err == nil {
				currentContent = latest.Content
				currentSHA = latest.SHA
			} else if errors.Is(err, ErrNotFound) {
				currentContent = defaultTemplate
				currentSHA = ""
			} else {
				return RemoteFile{}, err
			}
		}

		doc := markdown.Parse(currentContent)
		doc.ApplyOps(ops)
		nextContent := doc.Serialize()

		newSHA, err := c.UpsertFile(ctx, filePath, nextContent, currentSHA, commitMsg)
		if err == nil {
			return RemoteFile{
				Content: nextContent,
				SHA:     newSHA,
				Path:    filePath,
			}, nil
		}
		if errors.Is(err, ErrConflict) {
			continue
		}
		return RemoteFile{}, err
	}

	return RemoteFile{}, fmt.Errorf("failed to sync %s after %d conflict retries", filePath, maxAttempts)
}

const logHeader = "# Log\n\n"

// PrependLogEntry prepends a log line (newest first) into _Log.md with automatic conflict retry.
func (c *Client) PrependLogEntry(ctx context.Context, logPath, entryLine string) (RemoteFile, error) {
	const maxAttempts = 4
	for attempt := 0; attempt < maxAttempts; attempt++ {
		content := logHeader
		sha := ""
		latest, err := c.FetchFile(ctx, logPath, "")
		if err == nil {
			content = latest.Content
			sha = latest.SHA
		} else if !errors.Is(err, ErrNotFound) {
			return RemoteFile{}, err
		}

		if strings.Contains(content, entryLine) {
			return RemoteFile{Content: content, SHA: sha, Path: logPath}, nil
		}

		var nextContent string
		if strings.HasPrefix(content, "#") {
			if idx := strings.Index(content, "\n"); idx >= 0 {
				header := content[:idx+1]
				rest := strings.TrimLeft(content[idx+1:], "\r\n")
				nextContent = header + "\n" + entryLine + "\n" + rest
			} else {
				nextContent = content + "\n\n" + entryLine + "\n"
			}
		} else {
			nextContent = logHeader + entryLine + "\n" + content
		}

		newSHA, err := c.UpsertFile(ctx, logPath, nextContent, sha, "todo(_Log.md): log activity")
		if err == nil {
			return RemoteFile{Content: nextContent, SHA: newSHA, Path: logPath}, nil
		}
		if errors.Is(err, ErrConflict) {
			continue
		}
		return RemoteFile{}, err
	}
	return RemoteFile{}, errors.New("failed to append to _Log.md after conflict retries")
}

func (c *Client) setHeaders(req *http.Request) {
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "obsidian-todo-tui/2.0")
}

func extractErrorMessage(body []byte) string {
	var parsed struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(body, &parsed); err == nil && parsed.Message != "" {
		return parsed.Message
	}
	return strings.TrimSpace(string(body))
}
