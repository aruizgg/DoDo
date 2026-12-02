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

func (c *Client) contentsURL() string {
	segments := strings.Split(strings.TrimPrefix(c.cfg.Path, "/"), "/")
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

// Fetch retrieves the latest version of the configured Markdown file from GitHub.
func (c *Client) Fetch(ctx context.Context) (RemoteFile, error) {
	return c.FetchIfModified(ctx, "")
}

// FetchIfModified retrieves the file using conditional GET (If-None-Match).
// If the remote file has not changed since the given ETag, it returns ErrNotModified
// without consuming GitHub API rate-limit quota.
func (c *Client) FetchIfModified(ctx context.Context, etag string) (RemoteFile, error) {
	reqURL := c.contentsURL()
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
		return RemoteFile{}, fmt.Errorf("github GET %d: %s", resp.StatusCode, extractErrorMessage(body))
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

// Update writes new content using optimistic locking via the file's SHA.
func (c *Client) Update(ctx context.Context, content, sha, message string) (string, error) {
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

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.contentsURL(), bytes.NewReader(raw))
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
		return "", fmt.Errorf("github PUT %d: %s", resp.StatusCode, extractErrorMessage(body))
	}

	var parsed contentsPutResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", err
	}
	return parsed.Content.SHA, nil
}

// SyncOps applies atomic task operations against the remote file.
// If another device modified the file concurrently (409 Conflict), it automatically
// fetches the latest version, replays the operations cleanly, and retries up to 3 times.
func (c *Client) SyncOps(ctx context.Context, baseContent, baseSHA string, ops []markdown.Op, commitMsg string) (RemoteFile, error) {
	if len(ops) == 0 {
		return RemoteFile{Content: baseContent, SHA: baseSHA, Path: c.cfg.Path}, nil
	}

	currentContent := baseContent
	currentSHA := baseSHA

	const maxAttempts = 4
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 || currentSHA == "" {
			latest, err := c.Fetch(ctx)
			if err != nil {
				return RemoteFile{}, err
			}
			currentContent = latest.Content
			currentSHA = latest.SHA
		}

		doc := markdown.Parse(currentContent)
		doc.ApplyOps(ops)
		nextContent := doc.Serialize()

		newSHA, err := c.Update(ctx, nextContent, currentSHA, commitMsg)
		if err == nil {
			return RemoteFile{
				Content: nextContent,
				SHA:     newSHA,
				Path:    c.cfg.Path,
			}, nil
		}
		if errors.Is(err, ErrConflict) {
			continue
		}
		return RemoteFile{}, err
	}

	return RemoteFile{}, fmt.Errorf("failed to sync after %d conflict retries", maxAttempts)
}

func (c *Client) setHeaders(req *http.Request) {
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "obsidian-todo-tui/1.0")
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
