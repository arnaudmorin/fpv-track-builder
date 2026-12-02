// Command fpv-track-builder serves a local web editor for FPV drone race tracks.
//
// The server only serves the embedded web page: tracks are saved in the
// browser (localStorage) and exported/imported as files, never on the server.
package main

import (
	"embed"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

//go:embed web
var webFS embed.FS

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

	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(static))

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	url := "http://" + ln.Addr().String()
	if host, port, _ := net.SplitHostPort(ln.Addr().String()); host == "0.0.0.0" || host == "::" {
		url = "http://localhost:" + port
	}
	log.Printf("FPV Track Builder running at %s (tracks are saved in your browser)", url)
	if *open {
		openBrowser(url)
	}
	log.Fatal(http.Serve(ln, mux))
}
