#!/usr/bin/env python3
"""Carimba uma versão (?v=AAAAMMDD-HHMM) nos assets locais do index.html.

O GitHub Pages manda Cache-Control: max-age=600 para tudo. Sem versão na URL, o
celular pode pegar o HTML novo com o JS antigo do cache (ex.: chip novo que não
reage ao toque). Rode isto antes de cada commit que mude js/ ou css/.
"""
import datetime, re, sys, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
index = root / 'index.html'
version = datetime.datetime.now().strftime('%Y%m%d-%H%M')
s = index.read_text(encoding='utf-8')
s, n1 = re.subn(r'(href="css/style\.css)(?:\?v=[^"]*)?(")', r'\1?v=' + version + r'\2', s)
s, n2 = re.subn(r'(src="js/[a-z_]+\.js)(?:\?v=[^"]*)?(")', r'\1?v=' + version + r'\2', s)
index.write_text(s, encoding='utf-8')
print(f'versão {version}: {n1} css + {n2} js carimbados em index.html')
if n1 == 0 or n2 == 0:
    sys.exit('nada carimbado — confira os padrões de URL em index.html')
