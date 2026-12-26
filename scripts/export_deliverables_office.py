"""Export SmartLab submissions. Run with Python 3.10+, python-docx, python-pptx,
Pillow and Chrome or Edge. Use --offline to skip the optional Mermaid download.
"""
import argparse
import html
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request
from collections import defaultdict
from zipfile import ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, Mm, Inches, RGBColor
from pptx import Presentation
from pptx.dml.color import RGBColor as SlideColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE
from pptx.util import Pt as SlidePt, Inches as SlideInches

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
DEFAULT = Path(r"C:\Users\cheng\Desktop\05_鸿蒙实习_烧录与工具\03_可交稿Word与PPT")
DECK = "SmartLab_第28题_答辩演示PPT"
FONT = "微软雅黑"
BLUE = "0A59F7"
INK = "0F172A"


def ink_box(im):
    box = ImageChops.difference(im, Image.new("RGB", im.size, "white")).getbbox()
    if not box or min(box[2]-box[0], box[3]-box[1]) < 8 or im.convert("L").getextrema()[0] > 220:
        raise ValueError("Blank diagram")
    return box


def crop(im, path, diagram=False):
    im = im.convert("RGB")
    im = im.crop(ink_box(im))
    if diagram:
        im = im.resize((1500, round(1500 * im.height / im.width)), Image.Resampling.LANCZOS)
    ImageOps.expand(im, 24, "white").save(path, dpi=(260, 260))


class Browser:
    def __init__(self, tmp):
        self.tmp = tmp
        choices = [Path(os.environ.get(var, base)) / exe
                   for var, base in [("ProgramFiles", r"C:\Program Files"),
                                     ("ProgramFiles(x86)", r"C:\Program Files (x86)"),
                                     ("LOCALAPPDATA", ".")]
                   for exe in ("Google/Chrome/Application/chrome.exe",
                               "Microsoft/Edge/Application/msedge.exe")]
        choices += [Path(p) for name in ("chrome", "chromium", "msedge") if (p := shutil.which(name))]
        self.exe = next((p for p in choices if p.is_file()), None)
        if not self.exe:
            raise FileNotFoundError("Install Chrome or Edge")
        self.extra = []

    def run(self, file, *flags):
        cmd = [str(self.exe), "--headless=new", "--disable-gpu", "--no-first-run",
               "--disable-background-networking", "--no-default-browser-check",
               f"--user-data-dir={self.tmp / 'profile'}", "--force-device-scale-factor=1",
               *self.extra, *flags, file.as_uri()]
        result = subprocess.run(cmd, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError(result.stderr.decode(errors="replace")[-800:])
        return result.stdout.decode("utf-8", errors="replace")

    def screenshot(self, body, path, height, diagram=False):
        page = path.with_suffix(".html")
        page.write_text('<!doctype html><meta charset="utf-8"><style>'
                        'body{margin:0;background:white;overflow:hidden}</style>' + body, "utf-8")
        self.run(page, f"--window-size=1600,{height}", "--virtual-time-budget=4000",
                 f"--screenshot={path}")
        with Image.open(path) as im:
            rgb = im.convert("RGB")
        crop(rgb, path, diagram)


def mermaid_js(offline, tmp):
    cache = ROOT / "scripts/.cache/mermaid.min.js"
    for folder in (cache.parent, ROOT / "scripts", ROOT, DOCS, DOCS / "assets",
                   ROOT / "node_modules/mermaid/dist"):
        file = folder / cache.name
        if file.is_file():
            return file
    if not offline:
        try:
            url = "https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"
            with urllib.request.urlopen(url, timeout=10) as response:
                data = response.read()
            if len(data) > 100000 and b"mermaid" in data:
                local = tmp / cache.name
                local.write_bytes(data)
                cache.parent.mkdir(exist_ok=True)
                shutil.copyfile(local, cache)
                return local
        except OSError as exc:
            print("Mermaid cache unavailable:", exc)
    return None


def font(size):
    for name in ("msyh.ttc", "simsun.ttc", "NotoSansCJK-Regular.ttc", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    raise RuntimeError("No diagram font available")


def arrow(draw, points, color, dashed=False):
    for (x, y), (u, v) in zip(points, points[1:]):
        distance = max(abs(x-u), abs(y-v))
        if not dashed or not distance:
            draw.line((x, y, u, v), color, 5)
            continue
        for i in range(0, int(distance), 28):
            draw.line([(x+(u-x)*t/distance, y+(v-y)*t/distance)
                       for t in (i, min(i+16, distance))], color, 5)
    x, y = points[-1]
    u, v = points[-2]
    dx, dy = x-u, y-v
    length = max(1, (dx*dx+dy*dy)**.5)
    a, b = dx/length, dy/length
    draw.polygon([(x, y), (x-21*a+11*b, y-21*b-11*a),
                  (x-21*a-11*b, y-21*b+11*a)], color)


def label(draw, xy, text, face, color="#16365B", bg=None, limit=420):
    if not text:
        return
    while face.size > 22 and max(map(face.getlength, text.splitlines())) > limit:
        face = face.font_variant(size=face.size-2)
    opts = dict(font=face, anchor="mm", align="center")
    if bg:
        a, b, c, d = draw.multiline_textbbox(xy, text, **opts)
        draw.rounded_rectangle((a-8, b-5, c+8, d+5), 9, bg)
    draw.multiline_text(xy, text, fill=color, **opts)


def sequence(lines):
    actors, messages = {}, []
    for line in lines:
        if m := re.fullmatch(r"(?:participant|actor)\s+(\w+)(?:\s+as\s+(.+))?", line):
            actors[m[1]] = m[2] or m[1]
        elif m := re.fullmatch(r"(\w+)\s*([-=>x)]+)[+-]?\s*(\w+)\s*:\s*(.*)", line):
            a, op, b, msg = m.groups()
            actors.setdefault(a, a)
            actors.setdefault(b, b)
            messages.append((a, b, msg, "--" in op))
    if not messages:
        raise ValueError("No sequence messages")
    step = max(520, 1500 // len(actors))
    im = Image.new("RGB", (len(actors)*step, 220+150*len(messages)), "white")
    draw = ImageDraw.Draw(im)
    xs = {key: step*i+step//2 for i, key in enumerate(actors)}
    for key, x in xs.items():
        draw.line((x, 120, x, im.height-40), "#ABC3E1", 4)
        draw.rounded_rectangle((x-220, 20, x+220, 120), 20, "#EAF2FF", "#3677D3", 4)
        label(draw, (x, 70), actors[key], font(44))
    for i, (a, b, msg, dashed) in enumerate(messages):
        x, u, y = xs[a], xs[b], 240+i*150
        route = [(x, y), (u, y)] if x != u else [(x,y),(x+180,y),(x+180,y+55),(x,y+55)]
        arrow(draw, route, "#087F77" if dashed else "#2863BA", dashed)
        label(draw, ((x+u)//2, y-42), msg, font(40), bg="white", limit=max(460,abs(u-x)-30))
    return im


def flow(lines):
    """Layer the graph after removing DFS back edges. Route cycles in side lanes."""
    names, edges, decisions = {}, [], set()
    node = r'([\w-]+?)\s*(?:\[(.*?)\]|\{(.*?)\}|\((.*?)\))?'
    link = r'\s*(-->|-\.([^.]*)\.->|==>|--\s+(.+?)\s+-->)\s*(?:\|([^|]+)\|)?\s*'

    def register(part):
        m = re.fullmatch(node, part.strip())
        if not m:
            raise ValueError(f"Unsupported flow node {part!r}")
        key = m[1]
        value = m[2] or m[3] or m[4]
        if value:
            names[key] = html.unescape(re.sub(r"<br\s*/?>", "\n", value.strip('"')))
        names.setdefault(key, key)
        if m[3]:
            decisions.add(key)
        return key

    for line in lines:
        if line.startswith(("style ", "classDef ", "class ", "linkStyle ", "subgraph ", "end")):
            continue
        parts = re.split(link, line)
        a = register(parts[0])
        for i in range(1, len(parts), 5):
            op, dotted, words, tag, target = parts[i:i+5]
            b = register(target)
            edges.append((a, b, tag or words or dotted or "", op.startswith("-.")))
            a = b
    children = defaultdict(list)
    for a, b, *_ in edges:
        children[a].append(b)
    seen, order = set(), []

    def visit(key):
        if key not in seen:
            seen.add(key)
            for child in children[key]:
                visit(child)
            order.append(key)

    for key in names:
        visit(key)
    rank = defaultdict(int)
    rows = defaultdict(list)
    for a in reversed(order):
        for b in children[a]:
            if order.index(b) < order.index(a):
                rank[b] = max(rank[b], rank[a]+1)
    for a in names:
        rows[rank[a]].append(a)

    cols = max(map(len, rows.values()))
    width = max(1460, cols*475)
    height = len(rows)*265
    # Reserve enough space for the widest label beyond the outermost rail.
    margin = max(600, 280+240*sum(rank[b] != rank[a]+1 for a,b,*_ in edges))
    im = Image.new("RGB", (width+2*margin, height+120), "white")
    draw = ImageDraw.Draw(im)
    pos = {}
    half = min(350, width//cols//2-28)
    for r, keys in rows.items():
        for j, k in enumerate(keys):
            pos[k] = (margin+int(width*(j+.5)/len(keys)), 120+r*265)
    tags = []
    lanes = [[], []]
    for a, b, tag, dashed in edges:
        x, y = pos[a]
        u, v = pos[b]
        color = "#B45309" if dashed or v <= y else "#3971AF"
        if v == y+265:
            route = [(x,y+62), (u,v-62)]
            tx, ty = (x+u)//2, (y+v)//2
        else:
            # Give return edges a separate entry port so opposing arrowheads
            # never share a shaft. Reuse the rail for disjoint cycles.
            center = margin+width//2
            side = int(x+u > 2*center or (x+u == 2*center and v > y))
            direction = 1 if side else -1
            low, high = sorted((y,v))
            lane = next((i for i, spans in enumerate(lanes[side])
                         if all(high < l or low > h for l,h in spans)), len(lanes[side]))
            if lane == len(lanes[side]):
                lanes[side].append([])
            lanes[side][lane].append((low,high))
            rail = (width+margin if side else margin) + direction*(105+lane*240)
            start = 1 if v >= y else -1
            top, bottom = y+start*(96+lane*18), v-start*(96+lane*18)
            if (x-center)*direction >= 0:
                top = y+(46 if a == b else 24)*start
                tail = [(x+direction*half,top)]
            else:
                tail = [(x+direction*95,y+start*62),(x+direction*95,top)]
            if (u-center)*direction >= 0:
                bottom = v-(46 if a == b else 24)*start
                head = [(u+direction*half,bottom)]
            else:
                head = [(u+direction*95,bottom),(u+direction*95,v-start*62)]
            route = tail+[(rail,top),(rail,bottom)]+head
            tx, ty = rail, (top+bottom)//2
        arrow(draw, route, color, dashed)
        tags.append(((tx,ty), tag, color))
    for k, (x,y) in pos.items():
        fill, line = ("#FFF5DC","#D97706") if k in decisions else (
            ("#E1F7F0","#059669") if not children[k] else ("#EBF3FF","#3976DA"))
        draw.rounded_rectangle((x-half,y-62,x+half,y+62), 40 if k in decisions else 22,
                               fill, line, 5)
        label(draw, (x,y), names[k], font(49), limit=half*2-32)
    for xy, tag, color in tags:
        label(draw, xy, tag, font(41), color, "white", 220)
    return im


def render(source, path, browser, js):
    if js:
        encoded = json.dumps(source).replace("<", r"\u003c")
        body = f"""<script src="{js.as_uri()}"></script><div id="chart"></div>
        <script>
        mermaid.initialize({{startOnLoad:false, theme:'base',
          themeVariables:{{fontFamily:'Microsoft YaHei',fontSize:'22px',
          primaryColor:'#eaf2ff',primaryBorderColor:'#3976da',lineColor:'#3971af'}},
          flowchart:{{htmlLabels:true,nodeSpacing:26,rankSpacing:36}}}});
        mermaid.render('graph1',{encoded}).then(result=>{{
          chart.innerHTML=result.svg;
          const svg=chart.querySelector('svg');
          svg.style.cssText='max-width:none;width:1580px;height:auto';
          if(svg.getBoundingClientRect().height>2340 || svg.querySelector('.error-icon'))
            document.body.replaceChildren();
        }}).catch(()=>document.body.replaceChildren())
        </script>"""
        try:
            browser.screenshot(body, path, 2400, True)
            return
        except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as exc:
            print("Using Pillow for", path.name, exc)
    lines = [s.strip() for s in re.split(r"[\n;]", source) if s.strip() and not s.strip().startswith("%%")]
    painter = sequence if lines[0].startswith("sequenceDiagram") else flow
    crop(painter(lines[1:]), path, True)


def word_element(parent, name, **attrs):
    el = OxmlElement("w:"+name)
    for key, val in attrs.items():
        el.set(qn("w:"+key), str(val))
    parent.append(el)
    return el


def typeface(item, size, color=INK, bold=False, family=FONT):
    f = item.font
    f.name, f.size, f.bold = family, Pt(size), bold
    f.color.rgb = RGBColor.from_string(color)
    fonts = item._element.get_or_add_rPr().rFonts
    for attr in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme"):
        fonts.attrib.pop(qn("w:"+attr), None)
    fonts.set(qn("w:eastAsia"), FONT)


def inline(p, text, size=10.5, bold=False, color=INK):
    for token in re.split(r"(\*\*.+?\*\*|\x60[^\x60]+\x60|\[[^]]+\]\([^)]+\))", text):
        if not token:
            continue
        if link := re.fullmatch(r"\[([^]]+)\]\(([^)]+)\)", token):
            typeface(p.add_run(link[1]), size, BLUE, bold)
            typeface(p.add_run(" ("+link[2]+")"), 8.5, "475569", family="Consolas")
        elif token.startswith("**") and token.endswith("**"):
            inline(p, token[2:-2], size, True, color)
        elif token.startswith(chr(96)) and token.endswith(chr(96)):
            typeface(p.add_run(token[1:-1]), size, "1E40AF", bold, "Consolas")
        else:
            typeface(p.add_run(token), size, color, bold)


def border(p, side, size):
    borders = word_element(p._p.get_or_add_pPr(), "pBdr")
    word_element(borders, side, val="single", sz=size, space=6, color=BLUE)


def academic_table(doc, rows):
    n = len(rows[0])
    table = doc.add_table(rows=0, cols=n)
    table.autofit = True
    props = table._tbl.tblPr
    borders = word_element(props, "tblBorders")
    for side in ("top", "bottom", "insideH"):
        inner = side == "insideH"
        word_element(borders, side, val="single", sz=4 if inner else 10,
                     color="D7E1ED" if inner else INK)
    margins = word_element(props, "tblCellMar")
    for side in ("top", "left", "bottom", "right"):
        word_element(margins, side, w=90, type="dxa")
    # Give short identifiers less room than prose, even with Word auto-fit enabled.
    weights = [min(40, max(5, max(len(row[i]) for row in rows)))**.65 for i in range(n)]
    for i, column in enumerate(table.columns):
        column.width = Mm(160*weights[i]/sum(weights))
    for j, values in enumerate(rows):
        row = table.add_row()
        props = row._tr.get_or_add_trPr()
        word_element(props, "cantSplit")
        if j == 0:
            word_element(props, "tblHeader")
        for i, cell in enumerate(row.cells):
            cell.width = table.columns[i].width
            if not j:
                word_element(cell._tc.get_or_add_tcPr(), "shd", fill="E2E8F0")
                edges = word_element(cell._tc.get_or_add_tcPr(), "tcBorders")
                word_element(edges, "bottom", val="single", sz=7, color="64748B")
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.17
            p.paragraph_format.keep_with_next = j == 0
            inline(p, values[i], 9.5, j == 0)
    doc.add_paragraph().paragraph_format.line_spacing = Pt(3)


def word_file(src, dest, browser, js):
    lines = src.read_text("utf-8-sig").splitlines()
    title = next((s[2:].strip() for s in lines if s.startswith("# ")), src.stem)
    doc = Document()
    doc.core_properties.title = title
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.left_margin = sec.right_margin = sec.top_margin = sec.bottom_margin = Mm(25)
    normal = doc.styles["Normal"]
    typeface(normal, 10.5)
    normal.paragraph_format.line_spacing = 1.35
    normal.paragraph_format.space_after = Pt(4)
    normal.paragraph_format.widow_control = True
    for i, (size, color) in enumerate([(16, INK), (13, BLUE), (11.5, "1E293B")], 1):
        style = doc.styles[f"Heading {i}"]
        typeface(style, size, color, True)
        style.paragraph_format.space_before = Pt(12)
        style.paragraph_format.space_after = Pt(8)
        style.paragraph_format.keep_with_next = True
    typeface(sec.header.paragraphs[0].add_run(title), 8.5, "64748B")
    footer = sec.footer.paragraphs[0]
    footer.alignment = 1
    for field in ("PAGE", "NUMPAGES"):
        if field == "NUMPAGES":
            typeface(footer.add_run("  /  "), 9, "64748B")
        word_element(footer._p, "fldSimple", instr=field)
    i = count = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line or line == "---":
            continue
        if m := re.match(r"^(\x60{3,}|~{3,})\s*(\S*)", line):
            start = i
            while i < len(lines) and not lines[i].strip().startswith(m[1]):
                i += 1
            if i == len(lines):
                raise ValueError(f"Unclosed fence in {src}:{start}")
            code = "\n".join(lines[start:i])
            i += 1
            if m[2].lower() == "mermaid":
                count += 1
                path = browser.tmp / f"{src.stem[:2]}-fig{count}.png"
                render(code, path, browser, js)
                p = doc.add_paragraph()
                p.alignment = 1
                p.paragraph_format.keep_with_next = True
                p.paragraph_format.line_spacing = 1
                with Image.open(path) as im:
                    width = min(5.9, 8.65*im.width/im.height)
                p.add_run().add_picture(str(path), width=Inches(width))
                cap = doc.add_paragraph()
                cap.alignment = 1
                typeface(cap.add_run(f"图 {count}"), 9.5, "475569", True)
            else:
                cell = doc.add_table(rows=1, cols=1).cell(0, 0)
                word_element(cell._tc.get_or_add_tcPr(), "shd", fill="F8FAFC")
                typeface(cell.paragraphs[0].add_run(code), 8.5, "1E293B", family="Consolas")
        elif line.startswith("|") and i < len(lines) and re.match(r"^\s*\|\s*:?-+", lines[i]):
            rows = []
            i += 1
            while True:
                rows.append([v.strip().replace(r"\|", "|") for v in
                             re.split(r"(?<!\\)\|", line.strip("|"))])
                if i >= len(lines) or not lines[i].strip().startswith("|"):
                    break
                line = lines[i].strip()
                i += 1
            if any(len(row) != len(rows[0]) for row in rows):
                raise ValueError(f"Uneven table in {src}:{i}")
            academic_table(doc, rows)
        elif m := re.match(r"^(#{1,6})\s+(.+)", line):
            level = min(3, len(m[1]))
            p = doc.add_heading(m[2].replace("**", ""), level)
            if level == 1:
                border(p, "bottom", 6)
        elif line.startswith(">"):
            p = doc.add_paragraph()
            border(p, "left", 24)
            word_element(p._p.get_or_add_pPr(), "shd", fill="F1F5F9")
            p.paragraph_format.left_indent = Mm(5)
            inline(p, line[1:].strip())
        elif re.match(r"^[-*+] ", line):
            inline(doc.add_paragraph(style="List Bullet"), line[2:])
        elif re.match(r"^\d+[.)]\s", line):
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Mm(7)
            p.paragraph_format.first_line_indent = Mm(-7)
            inline(p, line)
        else:
            inline(doc.add_paragraph(), line)
    doc.save(dest)
    check = Document(dest)
    if len(check.inline_shapes) != count:
        raise ValueError(f"Missing diagrams in {dest}")
    verify_images(dest)
    print(dest.name, len(check.tables), "tables,", count, "figures", flush=True)


# Ask Chromium for the actual layout, including JS-generated headers and footers.
# Range rectangles preserve Chinese line breaks, inline emphasis and CSS grid sizing.
LAYOUT = r"""
<style>main{transform:none!important;position:static!important}
main section{display:flex!important;flex-direction:column}
</style><script>
const result = Array.from(document.querySelectorAll('main section')).map(section=>{
  const origin=section.getBoundingClientRect(), items=[];
  function box(r){return [r.left-origin.left,r.top-origin.top,r.width,r.height]}
  function visit(el){
    const css=getComputedStyle(el), r=el.getBoundingClientRect();
    if(css.display==='none'||css.visibility==='hidden')return;
    const rect=box(r);
    if(el.localName==='svg'){
      items.push({rect,svg:el.outerHTML,color:css.color,font:css.font,
                  name:el.getAttribute('aria-label')||'SmartLab',link:el.closest('a')?.href});
      return;
    }
    if(css.backgroundColor!=='rgba(0, 0, 0, 0)' && el!==section)
      items.push({rect,fill:css.backgroundColor,radius:parseFloat(css.borderRadius),
                  stroke:parseFloat(css.borderWidth),edge:css.borderColor});
    for(const side of ['Top','Bottom','Left']){
      const w=parseFloat(css['border'+side+'Width']);
      if(w && !parseFloat(css.borderRadius)){
        const [x,y,a,b]=rect;
        items.push({rect:side==='Left'?[x,y,w,b]:[x,side==='Top'?y:y+b-w,a,w],
                    fill:css['border'+side+'Color']});
      }
    }
    for(const n of el.childNodes){
      if(n.nodeType===1){visit(n);continue}
      if(n.nodeType!==3||!n.data.trim())continue;
      const range=document.createRange();
      let prev=null;
      for(let i=0;i<n.length;){
        const ch=String.fromCodePoint(n.data.codePointAt(i));
        range.setStart(n,i);i+=ch.length;range.setEnd(n,i);
        const b=range.getBoundingClientRect();
        if(!b.width)continue;
        if(!prev||Math.abs(prev.rect[1]-(b.top-origin.top))>2){
          prev={rect:box(b),text:'',size:parseFloat(css.fontSize),color:css.color,
                bold:+css.fontWeight>=600, family:css.fontFamily,link:el.closest('a')?.href};
          items.push(prev);
        }
        prev.text+=ch;
        prev.rect[2]=b.right-origin.left-prev.rect[0];
      }
    }
  }
  visit(section);
  return {items,notes:section.dataset.note,title:section.dataset.title};
});
document.body.replaceChildren();
const output=document.createElement('pre');
output.id="layout";output.textContent=JSON.stringify(result);document.body.append(output);
</script>
"""


def slide_layout(browser, src):
    page = browser.tmp / "layout.html"
    page.write_text(src.read_text("utf-8-sig").replace("</body>", LAYOUT+"</body>"), "utf-8")
    dom = browser.run(page, "--window-size=1440,810", "--dump-dom")
    data = re.search(r'<pre id="layout">(.*?)</pre>', dom, re.S)
    if not data:
        raise ValueError("Chrome did not return a slide layout")
    slides = json.loads(html.unescape(data[1]))
    if len(slides) != 15 or not all(s["notes"] and s["items"] for s in slides):
        raise ValueError("Expected 15 populated sections with data-note")
    return slides


def color(css):
    return SlideColor(*(int(v) for v in re.findall(r"\d+", css)[:3]))


def px(n):
    return SlidePt(n * 2/3)


def card(slide, item):
    x,y,w,h = item["rect"]
    if min(w,h) <= 0:
        return
    radius = item.get("radius", 0)
    kind = MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE
    shape = slide.shapes.add_shape(kind, px(x), px(y), px(w), px(h))
    if radius:
        shape.adjustments[0] = min(.5, radius/min(w,h))
    shape.shadow.inherit = False
    shape.fill.solid()
    shape.fill.fore_color.rgb = color(item["fill"])
    if item.get("stroke"):
        shape.line.color.rgb = color(item["edge"])
        shape.line.width = px(item["stroke"])
    else:
        shape.line.fill.background()


def text_shape(slide, item):
    x,y,w,h = item["rect"]
    text = item["text"]
    if not text.strip():
        return
    shape = slide.shapes.add_textbox(px(x),px(y),px(w+2),px(h))
    frame = shape.text_frame
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.word_wrap = False
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    p = frame.paragraphs[0]
    p.space_before = p.space_after = SlidePt(0)
    run = p.add_run()
    run.text = text
    face = ("Consolas" if "Consolas" in item["family"] else
            "Microsoft YaHei" if re.search(r"[^\x00-\x7f]", text) else "Segoe UI")
    f = run.font
    f.name, f.bold = face, item["bold"]
    f.color.rgb = color(item["color"])
    # CSS uses negative tracking on headings. Fit each line to its measured width.
    f.size = px(item["size"]*.96)
    props = run._r.get_or_add_rPr()
    props.set("lang", "zh-CN")
    ea = props.makeelement("{http://schemas.openxmlformats.org/drawingml/2006/main}ea",
                           {"typeface":"Microsoft YaHei"})
    props.append(ea)
    if item.get("link"):
        shape.click_action.hyperlink.address = item["link"]


def picture(slide, item, browser, images):
    x,y,w,h = item["rect"]
    svg = item["svg"]
    if svg not in images:
        path = browser.tmp / f"svg{len(images)}.png"
        body = (f'<style>svg{{display:block;width:1552px;height:auto;margin:24px;'
                f'color:{item["color"]};font:{item["font"]}}}</style>' + svg)
        browser.screenshot(body, path, max(1200, round(1552*h/w)+100))
        images[svg] = path
    path = images[svg]
    with Image.open(path) as im:
        scale = min(w/im.width, h/im.height)
        a,b = im.width*scale, im.height*scale
    pic = slide.shapes.add_picture(str(path),px(x+(w-a)/2),px(y+(h-b)/2),px(a),px(b))
    pic.name = item["name"]
    if item.get("link"):
        pic.click_action.hyperlink.address = item["link"]


def verify_images(path):
    with ZipFile(path) as archive:
        for name in archive.namelist():
            if "/media/" in name and name.endswith(".png"):
                with archive.open(name) as stream, Image.open(stream) as im:
                    ink_box(im.convert("RGB"))


def presentation(browser, dest, data):
    deck = Presentation()
    deck.slide_width, deck.slide_height = SlideInches(40/3), SlideInches(7.5)
    images = {}
    for page in data:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.name = page["title"]
        slide.notes_slide.notes_text_frame.text = page["notes"]
        for item in page["items"]:
            if "svg" in item:
                picture(slide, item, browser, images)
            elif "text" in item:
                text_shape(slide, item)
            else:
                card(slide, item)
    deck.save(dest)
    check = Presentation(dest)
    if len(check.slides) != 15:
        raise ValueError("Invalid slide count")
    for slide, page in zip(check.slides, data):
        expected = [i["text"] for i in page["items"] if i.get("text","").strip()]
        actual = [s.text for s in slide.shapes if s.has_text_frame and s.text]
        if expected != actual or slide.notes_slide.notes_text_frame.text != page["notes"]:
            raise ValueError(f"Missing text or notes on {slide.name}")
    verify_images(dest)
    print(dest.name, "15 slides,", len(images), "unique images")


def print_pdf(browser, src, path):
    browser.run(src, "--no-pdf-header-footer", f"--print-to-pdf={path}")
    raw = path.read_bytes()
    pages = re.findall(rb"/Type\s*/Page\b", raw)
    boxes = re.findall(rb"/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)", raw)
    if len(pages) != 15 or not boxes or any(abs(float(w)/float(h)-16/9)>.01 for w,h in boxes):
        raise ValueError(f"Expected 15 widescreen pages, found {len(pages)} pages and {len(boxes)} boxes")
    print(path.name, "15 widescreen pages", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=DEFAULT)
    parser.add_argument("--offline", action="store_true", help="Skip Mermaid download")
    parser.add_argument("--trusted-local-only", action="store_true",
                        help="For restricted test hosts only. Disable Chromium sandbox for trusted "
                             "local HTML, block DNS and force Pillow without loading Mermaid JS.")
    args = parser.parse_args()
    out = args.out.expanduser().resolve()
    if out.is_relative_to(ROOT):
        parser.error("Choose an output folder outside the repository")
    sources = sorted((DOCS / "deliverables").glob("*.md"))
    if not sources:
        parser.error("No Markdown deliverables found")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out, prefix=".office-", ignore_cleanup_errors=True) as folder:
        tmp = Path(folder)
        browser = Browser(tmp)
        if args.trusted_local_only:
            print("Warning: Chromium sandbox disabled for trusted local test input only.")
            browser.extra = ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND"]
            js = None
        else:
            js = mermaid_js(args.offline, tmp)
        print("Diagram renderer:", js or "Pillow", flush=True)
        files = []
        for src in sources:
            dest = tmp / (src.stem+".docx")
            word_file(src, dest, browser, js)
            files.append(dest)
        src = DOCS / "defense_ppt.html"
        pdf, ppt = tmp / (DECK+".pdf"), tmp / (DECK+".pptx")
        print_pdf(browser, src, pdf)
        presentation(browser, ppt, slide_layout(browser, src))
        for file in [*files, pdf, ppt]:
            file.replace(out / file.name)
    print("Verified exports in", out)


if __name__ == "__main__":
    main()
