#!/usr/bin/env python3
"""
Chess Troll AI — servidor estático local.

Por que um servidor (e não abrir o index.html direto):
  - O Stockfish roda em um Web Worker; browsers exigem mesma origem para
    criar workers a partir de file:// em vários casos.
  - Este servidor adiciona cabeçalhos CORS abertos, o que permite usar o
    site dentro de previews/iframes sandbox e acessar pelo celular na
    mesma rede Wi-Fi.

Uso:
  python3 server.py            # porta 8080
  python3 server.py 9000       # porta customizada

Depois abra http://localhost:8080 no Chromebook e
http://<IP-DO-COMPUTADOR>:8080 no celular (mesma rede).
"""

import http.server
import os
import socket
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".wasm": "application/wasm",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # CORS aberto: permite o site dentro de iframes/preview com origem opaca.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[cta] %s\n" % (fmt % args))


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with Server(("0.0.0.0", PORT), Handler) as httpd:
        print("=" * 56)
        print("  Chess Troll AI — servidor rodando")
        print("  Chromebook : http://localhost:%d" % PORT)
        print("  Celular    : http://%s:%d  (mesma rede Wi-Fi)" % (lan_ip(), PORT))
        print("  Ctrl+C para parar")
        print("=" * 56)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[cta] encerrado")
