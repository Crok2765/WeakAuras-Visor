package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const Version = "1.0.1"

//go:embed web
var webFS embed.FS

type Config struct {
	Game string `json:"game"`
}

var (
	cfgMu   sync.Mutex
	cfg     Config
	cfgPath string
	lastPing atomic.Int64
)

func loadCfg() {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	dir = filepath.Join(dir, "WeakAurasVisor")
	os.MkdirAll(dir, 0o755)
	cfgPath = filepath.Join(dir, "config.json")
	if b, err := os.ReadFile(cfgPath); err == nil {
		json.Unmarshal(b, &cfg)
	}
	if cfg.Game == "" || !isGameDir(cfg.Game) {
		if g := detectGame(); g != "" {
			cfg.Game = g
			saveCfg()
		}
	}
}

func saveCfg() {
	b, _ := json.MarshalIndent(cfg, "", "  ")
	os.WriteFile(cfgPath, b, 0o644)
}

func isGameDir(p string) bool {
	if p == "" {
		return false
	}
	for _, n := range []string{"Data", "WTF", "Interface"} {
		if st, err := os.Stat(findCI(p, n)); err == nil && st.IsDir() {
			return true
		}
	}
	return false
}

func detectGame() string {
	if v := os.Getenv("WAV_GAME"); v != "" && isGameDir(v) {
		return v
	}
	exe, _ := os.Executable()
	d := filepath.Dir(exe)
	for i := 0; i < 4 && d != ""; i++ {
		if isGameDir(d) {
			return d
		}
		nd := filepath.Dir(d)
		if nd == d {
			break
		}
		d = nd
	}
	return ""
}

/* ---------- case-insensitive path lookup ---------- */
var ciCache sync.Map

func findCI(base, rel string) string {
	rel = strings.ReplaceAll(rel, "\\", "/")
	parts := strings.Split(rel, "/")
	cur := base
	for _, p := range parts {
		if p == "" {
			continue
		}
		try := filepath.Join(cur, p)
		if runtime.GOOS == "windows" {
			cur = try
			continue
		}
		if _, err := os.Lstat(try); err == nil {
			cur = try
			continue
		}
		key := cur
		var names []string
		if v, ok := ciCache.Load(key); ok {
			names = v.([]string)
		} else {
			ents, err := os.ReadDir(cur)
			if err != nil {
				return try
			}
			for _, e := range ents {
				names = append(names, e.Name())
			}
			ciCache.Store(key, names)
		}
		found := try
		for _, n := range names {
			if strings.EqualFold(n, p) {
				found = filepath.Join(cur, n)
				break
			}
		}
		cur = found
	}
	return cur
}

/* ---------- MPQ archives ---------- */
var (
	mpqMu   sync.Mutex
	mpqs    []*MPQ
	mpqGame string
)

func archives() []*MPQ {
	mpqMu.Lock()
	defer mpqMu.Unlock()
	cfgMu.Lock()
	g := cfg.Game
	cfgMu.Unlock()
	if g == mpqGame {
		return mpqs
	}
	for _, m := range mpqs {
		m.f.Close()
	}
	mpqs, mpqGame = nil, g
	if g == "" {
		return nil
	}
	type cand struct {
		path string
		rank int
		name string
	}
	var cs []cand
	data := findCI(g, "Data")
	add := func(dir string, locale bool) {
		ents, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range ents {
			n := strings.ToLower(e.Name())
			if e.IsDir() || !strings.HasSuffix(n, ".mpq") {
				continue
			}
			stem := strings.TrimSuffix(n, ".mpq")
			r := 0
			if strings.HasPrefix(stem, "patch") {
				r = 2
			}
			if locale {
				r++
			}
			cs = append(cs, cand{filepath.Join(dir, e.Name()), r, stem})
		}
	}
	add(data, false)
	if ents, err := os.ReadDir(data); err == nil {
		for _, e := range ents {
			if e.IsDir() && len(e.Name()) == 4 {
				add(filepath.Join(data, e.Name()), true)
			}
		}
	}
	sort.Slice(cs, func(i, j int) bool {
		if cs[i].rank != cs[j].rank {
			return cs[i].rank > cs[j].rank
		}
		return cs[i].name > cs[j].name
	})
	for _, c := range cs {
		if m, err := OpenMPQ(c.path); err == nil {
			mpqs = append(mpqs, m)
		} else {
			log.Println("MPQ", c.path, err)
		}
	}
	return mpqs
}

/* ---------- textures ---------- */
var (
	texCache sync.Map // key -> []byte (png) or nil
)

func gameFile(rel string) []byte {
	cfgMu.Lock()
	g := cfg.Game
	cfgMu.Unlock()
	if g == "" {
		return nil
	}
	if b, err := os.ReadFile(findCI(g, rel)); err == nil {
		return b
	}
	for _, m := range archives() {
		if b, err := m.Read(strings.ReplaceAll(rel, "/", "\\")); err == nil {
			return b
		}
	}
	return nil
}

func loadTexture(p string) []byte {
	p = strings.ReplaceAll(strings.TrimSpace(p), "/", "\\")
	key := strings.ToLower(p)
	if v, ok := texCache.Load(key); ok {
		b, _ := v.([]byte)
		return b
	}
	var cands []string
	low := strings.ToLower(p)
	if !strings.Contains(p, "\\") {
		cands = append(cands, "Interface\\Icons\\"+p)
	} else {
		cands = append(cands, p)
	}
	var out []byte
	for _, c := range cands {
		lc := strings.ToLower(c)
		var tries []string
		if strings.HasSuffix(lc, ".blp") || strings.HasSuffix(lc, ".tga") {
			tries = []string{c}
		} else {
			tries = []string{c + ".blp", c + ".tga", c + ".BLP", c + ".TGA"}
		}
		for _, t := range tries {
			d := gameFile(t)
			if d == nil {
				continue
			}
			var img image.Image
			var err error
			if strings.HasSuffix(strings.ToLower(t), ".tga") {
				img, err = decodeTGA(d)
			} else {
				img, err = decodeBLP(d)
			}
			if err != nil {
				log.Println("tex", t, err)
				continue
			}
			var buf bytes.Buffer
			enc := png.Encoder{CompressionLevel: png.BestSpeed}
			enc.Encode(&buf, img)
			out = buf.Bytes()
			break
		}
		if out != nil {
			break
		}
	}
	_ = low
	texCache.Store(key, out)
	return out
}

/* ---------- WeakAuras.lua files ---------- */
type Account struct {
	Account string `json:"account"`
	Path    string `json:"path"`
	Size    int64  `json:"size"`
	Mtime   int64  `json:"mtime"`
}

func accounts() []Account {
	cfgMu.Lock()
	g := cfg.Game
	cfgMu.Unlock()
	var out []Account
	if g == "" {
		return out
	}
	acc := findCI(g, "WTF/Account")
	ents, err := os.ReadDir(acc)
	if err != nil {
		return out
	}
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		p := findCI(filepath.Join(acc, e.Name()), "SavedVariables/WeakAuras.lua")
		if st, err := os.Stat(p); err == nil {
			out = append(out, Account{e.Name(), p, st.Size(), st.ModTime().UnixMilli()})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Mtime > out[j].Mtime })
	return out
}

/* ---------- folder picker (Windows) ---------- */
func pickFolder() string {
	if runtime.GOOS != "windows" {
		return ""
	}
	ps := `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; ` +
		`$w=New-Object System.Windows.Forms.Form; $w.TopMost=$true; $w.ShowInTaskbar=$false; $w.FormBorderStyle='None'; $w.StartPosition='CenterScreen'; $w.Size=New-Object System.Drawing.Size(1,1); $w.Opacity=0; $w.Show(); $w.Activate(); ` +
		`$f=New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description='Elige la carpeta de World of Warcraft 3.3.5a (donde esta Wow.exe)'; $f.ShowNewFolderButton=$false; ` +
		`$r=$f.ShowDialog($w); $w.Close(); if($r -eq 'OK'){[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write($f.SelectedPath)}`
	cmd := exec.Command("powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-Command", ps)
	hideWindow(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	b, err := cmd.Output()
	if err != nil {
		log.Println("selector de carpeta:", err, stderr.String())
		return ""
	}
	if stderr.Len() > 0 {
		log.Println("selector de carpeta (aviso):", stderr.String())
	}
	return strings.TrimSpace(string(b))
}

/* ---------- search drives for Wow.exe ---------- */
func findGames() []string {
	var roots []string
	if runtime.GOOS == "windows" {
		for c := 'C'; c <= 'Z'; c++ {
			r := string(c) + `:\`
			if _, err := os.Stat(r); err == nil {
				roots = append(roots, r)
			}
		}
	} else {
		roots = []string{"/tmp"}
	}
	skip := map[string]bool{"windows": true, "$recycle.bin": true, "system volume information": true, "programdata": true, "appdata": true, "node_modules": true, "winsxs": true, "$windows.~ws": true, "$winreagent": true, "recovery": true, "msocache": true, ".git": true}
	deadline := time.Now().Add(12 * time.Second)
	seen := map[string]bool{}
	var out []string
	type item struct {
		dir   string
		depth int
	}
	for _, r := range roots {
		q := []item{{r, 0}}
		for len(q) > 0 && time.Now().Before(deadline) {
			it := q[0]
			q = q[1:]
			ents, err := os.ReadDir(it.dir)
			if err != nil {
				continue
			}
			for _, e := range ents {
				n := strings.ToLower(e.Name())
				if !e.IsDir() {
					if n == "wow.exe" && isGameDir(it.dir) && !seen[strings.ToLower(it.dir)] {
						seen[strings.ToLower(it.dir)] = true
						out = append(out, it.dir)
					}
					continue
				}
				if it.depth < 4 && !skip[n] && !strings.HasPrefix(n, ".") {
					q = append(q, item{filepath.Join(it.dir, e.Name()), it.depth + 1})
				}
			}
		}
	}
	return out
}

/* ---------- HTTP ---------- */
func jsonOut(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

func localOnly(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := net.SplitHostPort(r.Host)
		if host != "127.0.0.1" && host != "localhost" {
			http.Error(w, "forbidden", 403)
			return
		}
		if o := r.Header.Get("Origin"); o != "" && !strings.HasPrefix(o, "http://127.0.0.1:") && !strings.HasPrefix(o, "http://localhost:") {
			http.Error(w, "forbidden", 403)
			return
		}
		h(w, r)
	}
}

func main() {
	loadCfg()
	if lf, err := os.OpenFile(filepath.Join(filepath.Dir(cfgPath), "log.txt"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644); err == nil {
		log.SetOutput(lf)
	}
	sub, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/status", localOnly(func(w http.ResponseWriter, r *http.Request) {
		cfgMu.Lock()
		g := cfg.Game
		cfgMu.Unlock()
		jsonOut(w, map[string]any{"app": true, "version": Version, "game": g, "gameOk": isGameDir(g), "accounts": accounts(), "os": runtime.GOOS})
	}))
	mux.HandleFunc("/api/game", localOnly(func(w http.ResponseWriter, r *http.Request) {
		var p string
		if r.Method == http.MethodPost {
			var body struct{ Path string }
			json.NewDecoder(r.Body).Decode(&body)
			p = strings.Trim(strings.TrimSpace(body.Path), `"`)
		} else {
			p = pickFolder()
		}
		if p == "" {
			jsonOut(w, map[string]any{"ok": false, "error": "cancelado"})
			return
		}
		// accept Wow.exe path or a subfolder
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			p = filepath.Dir(p)
		}
		for i := 0; i < 3 && !isGameDir(p); i++ {
			p = filepath.Dir(p)
		}
		if !isGameDir(p) {
			jsonOut(w, map[string]any{"ok": false, "error": "En esa carpeta no están Data, WTF ni Interface. Elige la carpeta donde está Wow.exe."})
			return
		}
		cfgMu.Lock()
		cfg.Game = p
		saveCfg()
		cfgMu.Unlock()
		texCache.Range(func(k, _ any) bool { texCache.Delete(k); return true })
		ciCache.Range(func(k, _ any) bool { ciCache.Delete(k); return true })
		jsonOut(w, map[string]any{"ok": true, "game": p})
	}))
	mux.HandleFunc("/api/find", localOnly(func(w http.ResponseWriter, r *http.Request) {
		jsonOut(w, map[string]any{"games": findGames()})
	}))
	mux.HandleFunc("/api/wa", localOnly(func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Query().Get("account")
		for _, a := range accounts() {
			if a.Account == name {
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store")
				http.ServeFile(w, r, a.Path)
				return
			}
		}
		http.Error(w, "no encontrado", 404)
	}))
	mux.HandleFunc("/api/tex", localOnly(func(w http.ResponseWriter, r *http.Request) {
		b := loadTexture(r.URL.Query().Get("p"))
		if b == nil {
			http.Error(w, "no encontrada", 404)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "max-age=3600")
		w.Write(b)
	}))
	mux.HandleFunc("/api/ping", localOnly(func(w http.ResponseWriter, r *http.Request) {
		lastPing.Store(time.Now().Unix())
		w.WriteHeader(204)
	}))

	ln, err := net.Listen("tcp", "127.0.0.1:47311")
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			log.Fatal(err)
		}
	}
	url := fmt.Sprintf("http://127.0.0.1:%d/", ln.Addr().(*net.TCPAddr).Port)
	log.Println("escuchando en", url, "juego:", cfg.Game)
	if os.Getenv("WAV_NOWINDOW") == "" {
		go openWindow(url)
	}
	// exit when the window stops pinging
	start := time.Now()
	go func() {
		for range time.Tick(5 * time.Second) {
			lp := lastPing.Load()
			if os.Getenv("WAV_NOWINDOW") != "" {
				continue
			}
			if lp == 0 && time.Since(start) > 3*time.Minute {
				os.Exit(0)
			}
			if lp != 0 && time.Now().Unix()-lp > 25 {
				os.Exit(0)
			}
		}
	}()
	log.Fatal(http.Serve(ln, mux))
}

func openWindow(url string) {
	if runtime.GOOS != "windows" {
		exec.Command("xdg-open", url).Start()
		return
	}
	prof := filepath.Join(os.Getenv("LOCALAPPDATA"), "WeakAurasVisor", "ventana")
	var browsers []string
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		if base == "" {
			continue
		}
		browsers = append(browsers,
			filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`),
			filepath.Join(base, `Google\Chrome\Application\chrome.exe`),
			filepath.Join(base, `BraveSoftware\Brave-Browser\Application\brave.exe`))
	}
	for _, b := range browsers {
		if _, err := os.Stat(b); err == nil {
			cmd := exec.Command(b, "--app="+url, "--user-data-dir="+prof, "--no-first-run", "--no-default-browser-check", "--window-size=1600,950")
			if cmd.Start() == nil {
				return
			}
		}
	}
	exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}
