// Command fpv-track-builder serves a local web editor for FPV drone race tracks.
package main

import (
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

//go:embed web
var webFS embed.FS

var validName = regexp.MustCompile(`^[A-Za-z0-9 _.-]{1,80}$`)

type trackStore struct{ dir string }

type trackInfo struct {
	Name     string    `json:"name"`
	Modified time.Time `json:"modified"`
}

func (s trackStore) path(name string) (string, error) {
	name = strings.TrimSpace(name)
	if !validName.MatchString(name) || strings.Contains(name, "..") {
		return "", errors.New("invalid track name (use letters, digits, space, _ . -)")
	}
	return filepath.Join(s.dir, name+".json"), nil
}

func (s trackStore) list(w http.ResponseWriter, _ *http.Request) {
	entries, err := os.ReadDir(s.dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	out := []trackInfo{}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, trackInfo{Name: strings.TrimSuffix(e.Name(), ".json"), Modified: info.ModTime()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Modified.After(out[j].Modified) })
	writeJSON(w, out)
}

func (s trackStore) get(w http.ResponseWriter, r *http.Request) {
	p, err := s.path(r.PathValue("name"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	data, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		http.NotFound(w, r)
		return
	} else if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func (s trackStore) put(w http.ResponseWriter, r *http.Request) {
	p, err := s.path(r.PathValue("name"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if !json.Valid(data) {
		http.Error(w, "body is not valid JSON", http.StatusBadRequest)
		return
	}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := os.Rename(tmp, p); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s trackStore) del(w http.ResponseWriter, r *http.Request) {
	p, err := s.path(r.PathValue("name"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8082", "listen address (use 0.0.0.0:8082 to expose on your LAN)")
	dataDir := flag.String("data", "tracks", "directory where saved tracks are stored")
	open := flag.Bool("open", false, "open the editor in the default browser")
	healthcheck := flag.String("healthcheck", "", "probe this URL and exit 0 if it answers 200 (for container health checks)")
	flag.Parse()

	if *healthcheck != "" {
		client := http.Client{Timeout: 3 * time.Second}
		resp, err := client.Get(*healthcheck)
		if err != nil {
			log.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			log.Fatalf("unhealthy: %s", resp.Status)
		}
		return
	}

	static, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	store := trackStore{dir: *dataDir}

	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(static))
	mux.HandleFunc("GET /api/tracks", store.list)
	mux.HandleFunc("GET /api/tracks/{name}", store.get)
	mux.HandleFunc("PUT /api/tracks/{name}", store.put)
	mux.HandleFunc("DELETE /api/tracks/{name}", store.del)

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	url := "http://" + ln.Addr().String()
	if host, port, _ := net.SplitHostPort(ln.Addr().String()); host == "0.0.0.0" || host == "::" {
		url = "http://localhost:" + port
	}
	log.Printf("FPV Track Builder running at %s (tracks saved in %s)", url, *dataDir)
	if *open {
		openBrowser(url)
	}
	log.Fatal(http.Serve(ln, mux))
}
