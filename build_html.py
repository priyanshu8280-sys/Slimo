"""Rebuilds "Slimo.html" (everything in one file) from the compressor folder."""
import base64, os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
r = lambda f: open('compressor/' + f, encoding='utf8').read()
h = r('index.html').replace('<link rel="stylesheet" href="style.css">', '<style>\n' + r('style.css') + '</style>')
h = h.replace('"logo.svg"', '"data:image/svg+xml;base64,' + base64.b64encode(r('logo.svg').encode()).decode() + '"')
for f in ('vendor/codecs.js', 'engine.js', 'app.js'): h = h.replace(f'<script src="{f}"></script>', '<script>' + r(f) + '</script>')
open('Slimo.html', 'w', encoding='utf8', newline='\n').write(h)
