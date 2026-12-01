#!/usr/bin/env python3
"""Gera lib/stockfish/engine-worker.js.

O worker precisa funcionar em qualquer origem — inclusive dentro de iframes
sandbox (origem opaca) e via importScripts — por isso o binário wasm é
embutido em base64 no próprio arquivo, em vez de ser buscado por fetch.
"""
import base64
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, 'lib', 'stockfish')

with open(os.path.join(LIB, 'stockfish.wasm'), 'rb') as f:
    b64 = base64.b64encode(f.read()).decode()

with open(os.path.join(LIB, 'stockfish.wasm.js')) as f:
    loader = f.read()

prelude = (
    "// Bootstrap do Stockfish (build niklasf/stockfish.js, SF multi-variante).\n"
    "// O binário wasm vai embutido em base64 para funcionar em qualquer origem,\n"
    "// inclusive dentro de iframes sandbox e workers criados via blob.\n"
    "self.Module = { wasmBinary: (function(){\n"
    '  var b = "' + b64 + '";\n'
    "  var bin = atob(b);\n"
    "  var bytes = new Uint8Array(bin.length);\n"
    "  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);\n"
    "  return bytes;\n"
    "})() };\n"
)

out = os.path.join(LIB, 'engine-worker.js')
with open(out, 'w') as f:
    f.write(prelude + loader)

print('ok:', out, os.path.getsize(out), 'bytes')
