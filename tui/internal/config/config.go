package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// Config holds the GitHub repository connection settings for obsidian-todo.
type Config struct {
	Owner  string `json:"owner"`
	Repo   string `json:"repo"`
	Branch string `json:"branch"`
	Path   string `json:"path"`
	Token  string `json:"token"`
}

// DefaultPath returns the config file path (~/.config/obsidian-todo/config.json on Linux/macOS,
// or %APPDATA%\obsidian-todo\config.json on Windows via os.UserConfigDir).
func DefaultPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		home, homeErr := os.UserHomeDir()
		if homeErr != nil {
			return "", err
		}
		dir = filepath.Join(home, ".config")
	}
	return filepath.Join(dir, "obsidian-todo", "config.json"), nil
}

// Load reads config from disk and overrides fields with environment variables if set.
func Load() (Config, error) {
	var cfg Config
	p, err := DefaultPath()
	if err == nil {
		data, readErr := os.ReadFile(p)
		if readErr == nil {
			_ = json.Unmarshal(data, &cfg)
		}
	}

	if v := strings.TrimSpace(os.Getenv("OBSIDIAN_TODO_OWNER")); v != "" {
		cfg.Owner = v
	}
	if v := strings.TrimSpace(os.Getenv("OBSIDIAN_TODO_REPO")); v != "" {
		cfg.Repo = v
	}
	if v := strings.TrimSpace(os.Getenv("OBSIDIAN_TODO_BRANCH")); v != "" {
		cfg.Branch = v
	}
	if v := strings.TrimSpace(os.Getenv("OBSIDIAN_TODO_PATH")); v != "" {
		cfg.Path = v
	}
	if v := strings.TrimSpace(os.Getenv("OBSIDIAN_TODO_TOKEN")); v != "" {
		cfg.Token = v
	}

	if cfg.Branch == "" {
		cfg.Branch = "main"
	}
	if cfg.Path == "" {
		cfg.Path = "_ToDo.md"
	}

	return cfg, nil
}

// IsValid checks whether all required fields are present.
func (c Config) IsValid() bool {
	return strings.TrimSpace(c.Owner) != "" &&
		strings.TrimSpace(c.Repo) != "" &&
		strings.TrimSpace(c.Path) != "" &&
		strings.TrimSpace(c.Token) != ""
}

// Save writes the config to disk with restrictive permissions (0600).
func Save(cfg Config) error {
	if !cfg.IsValid() {
		return errors.New("config is incomplete: owner, repo, path, and token are required")
	}
	if strings.TrimSpace(cfg.Branch) == "" {
		cfg.Branch = "main"
	}
	p, err := DefaultPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o600)
}
