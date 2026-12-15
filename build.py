"""Generate high-resolution icons, stage only runtime files and verify the installer."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from shutil import copy2
import json
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent
PLUGIN = ROOT / 'eu.re0.homeassistant.sdPlugin'
DIST = ROOT / 'dist'
INK, DIM, GOLD, SEA, SKY, RED = '#122133', '#849caf', '#ffcf57', '#54e3b2', '#54cbff', '#ff7d78'


def icon(name):
    s = 6
    im = Image.new('RGBA', (96*s, 96*s))
    d = ImageDraw.Draw(im)
    def box(points): return tuple(v*s for v in points)
    def line(points, color, w=5):
        d.line(box(points), color, w*s, joint='curve')
        for x,y in (points[:2], points[-2:]): dot(x,y,w/2,color)
    def dot(x,y,r,c): d.ellipse(box((x-r,y-r,x+r,y+r)),fill=c)
    def rect(points, r, c): d.rounded_rectangle(box(points),r*s,fill=c)
    def poly(points,c): d.polygon(box(points),fill=c)
    def ring(points,c,w=5): d.ellipse(box(points),outline=c,width=w*s)
    rect((2,2,94,94),21,INK)
    if name == 'home':
        poly((12,43,48,13,84,43,79,49,76,47,76,78,20,78,20,47,17,49), SKY)
        line((48,77,48,39),INK,4)
        line((33,51,48,64,63,51),INK,4)
        for x,y in [(33,50),(48,38),(63,50)]: dot(x,y,5,INK)
    elif name.startswith('light-'):
        on = name.endswith('-on')
        c = GOLD if on else DIM
        dot(48,40,20,c)
        rect((37,45,59,65),5,c)
        if on:
            for a,b,x,y in [(48,12,48,8),(22,18,26,22),(74,18,70,22),(15,40,20,40),(76,40,81,40)]: line((a,b,x,y),c,4)
            line((41,41,48,48,55,41),INK,3)
            line((48,48,48,58),INK,3)
        else:
            dot(48,40,15,INK)
            rect((42,47,54,60),2,INK)
        line((40,72,56,72),c,5)
        line((45,79,51,79),c,4)
    elif name.startswith('switch-'):
        on = name.endswith('-on')
        c = SEA if on else DIM
        rect((12,26,84,70),22,c)
        rect((17,31,79,65),17,INK)
        dot(62 if on else 34,48,13,c)
        if on: line((32,42,32,54),c,4)
        else: ring((56,42,68,54),c,3)
    elif name in ['play','pause']:
        c = SEA if name == 'pause' else SKY
        ring((13,13,83,83),c)
        if name == 'play': poly((39,30,66,48,39,66),c)
        else:
            for x in [35,51]: rect((x,33,x+10,63),3,c)
    elif name in ['previous','next']:
        poly((18,23,58,48,18,73),SKY)
        rect((63,23,73,73),4,SKY)
        if name == 'previous': im = ImageOps.mirror(im)
    elif name == 'brightness':
        import math
        dot(48,48,19,GOLD)
        for i in range(8):
            x,y = math.cos(i*math.pi/4), math.sin(i*math.pi/4)
            line((48+27*x,48+27*y,48+36*x,48+36*y),GOLD,6)
    elif name in ['volume','mute']:
        c = SKY if name == 'volume' else RED
        poly((13,37,27,37,47,20,47,76,27,59,13,59),c)
        if name == 'mute':
            line((60,39,78,57),c); line((60,57,78,39),c)
        else:
            for r in [20,33]: d.arc(box((47-r,48-r,47+r,48+r)),-50,50,c,5*s)
    elif name == 'offline':
        ring((16,16,80,80),RED)
        line((48,32,48,51),RED,6)
        dot(48,63,4,RED)
    else: raise ValueError(name)
    return im.resize((144,144),Image.Resampling.LANCZOS)


def build():
    manifest = json.loads((PLUGIN/'manifest.json').read_text('utf-8'))
    names = ['home','light-off','light-on','switch-off','switch-on','play','pause',
             'previous','next','brightness','volume','mute','offline']
    DIST.mkdir(exist_ok=True)
    (PLUGIN/'icons').mkdir(exist_ok=True)
    preview = Image.new('RGB',(104*len(names),104),'#0c1421')
    files = ['manifest.json','plugin.html','pi.html','common.js','plugin.js','ha.js','pi.js']
    for i,name in enumerate(names):
        image = icon(name)
        path = f'icons/{name}.png'
        image.save(PLUGIN/path, optimize=True)
        files.append(path)
        thumb = image.resize((92,92),Image.Resampling.LANCZOS)
        preview.paste(thumb,(i*104+6,6),thumb)
    preview.save(DIST/'icons.png')
    installer = DIST / f"HomeAssistant-{manifest['Version']}.streamDeckPlugin"
    # Use an inheriting staging directory in confined Windows environments.
    bundle = DIST/'.stage'/PLUGIN.name
    (bundle/'icons').mkdir(parents=True, exist_ok=True)
    for path in files: copy2(PLUGIN/path,bundle/path)
    with ZipFile(installer,'w',ZIP_DEFLATED) as z:
        for path in files: z.write(bundle/path,PLUGIN.name+'/'+path)
    with ZipFile(installer) as z:
        assert z.testzip() is None
        assert set(z.namelist()) == {PLUGIN.name+'/'+path for path in files}
        for path in files: assert z.read(PLUGIN.name+'/'+path) == (PLUGIN/path).read_bytes()
    source = DIST / f"HomeAssistant-{manifest['Version']}-source.zip"
    sources = ['build.py', 'README.md', 'tests/replay.mjs', 'tests/inspector.html', 'dist/icons.png']
    sources.extend(PLUGIN.name+'/'+path for path in files)
    with ZipFile(source,'w',ZIP_DEFLATED) as z:
        for path in sources: z.write(ROOT/path,ROOT.name+'/'+path)
    with ZipFile(source) as z:
        assert z.testzip() is None and len(z.namelist()) == len(sources)
    print(installer, source, sep='\n')


if __name__ == '__main__': build()
