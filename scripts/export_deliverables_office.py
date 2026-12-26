"""Export SmartLab submissions. Run with Python 3.10+, python-docx, python-pptx,
Pillow and Chrome or Edge. Use --offline to skip the optional Mermaid download.
"""
import argparse
import base64
import hashlib
import html
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from urllib.parse import unquote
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
    ImageOps.expand(im, 16 if diagram else 24, "white").save(path, dpi=(260, 260))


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
        self.images = {}
        self.keep_pngs = None

    def run(self, file, *flags, scale=1):
        cmd = [str(self.exe), "--headless=new", "--disable-gpu", "--no-first-run",
               "--disable-background-networking", "--no-default-browser-check",
               f"--user-data-dir={self.tmp / 'profile'}", f"--force-device-scale-factor={scale}",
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
                 f"--screenshot={path}", scale=2 if diagram else 1)
        with Image.open(path) as im:
            if diagram and (im.width < 3200 or im.height < height * 2):
                raise ValueError(f"Expected 2x Chrome capture, got {im.size}")
            rgb = im.convert("RGB")
        crop(rgb, path, diagram)

    def diagram(self, source, js=None):
        """Cache by resolved SVG path or exact Mermaid source for this run."""
        if source not in self.images:
            digest = hashlib.sha256(str(source).encode()).hexdigest()[:12]
            stem = source.stem if isinstance(source, Path) else "mermaid"
            path = self.tmp / f"{stem}-{digest}.png"
            if isinstance(source, Path):
                render_svg(source, path, self)
            else:
                render(source, path, self, js)
            if self.keep_pngs:
                shutil.copyfile(path, self.keep_pngs / path.name)
            self.images[source] = path
        return self.images[source]


def render_svg(src, path, browser):
    # An image context keeps SVG scripts inert and isolates its CSS from the wrapper.
    data = src.read_bytes()
    root = ET.fromstring(data)
    if root.tag != "{http://www.w3.org/2000/svg}svg":
        raise ValueError(f"Expected an SVG document: {src}")
    if box := root.get("viewBox"):
        _, _, w, h = map(float, re.split(r"[\s,]+", box.strip()))
    else:
        w, h = (float(root.get(k, "0").removesuffix("px")) for k in ("width", "height"))
    if not (w > 0 and h > 0):
        raise ValueError(f"Missing or invalid SVG dimensions: {src}")
    height = math.ceil(1200 * h / w)
    encoded = base64.b64encode(data).decode()
    body = (f'<img width="1200" height="{height}" style="display:block" '
            f'onerror="this.remove()" src="data:image/svg+xml;base64,{encoded}">')
    try:
        browser.screenshot(body, path, max(1000, height + 120), True)
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"Chrome could not render {src}: {exc}") from exc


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
    link = r'\s*(<?-->|-\.([^.]*)\.->|==>|--\s+(.+?)\s+-->)\s*(?:\|([^|]+)\|)?\s*'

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
            if op == "<-->":
                edges.append((b, a, "", False))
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


MUTED = "64748B"
ROMAN = "Times New Roman"
ACADEMIC_FIELDS = ("课题名称", "文档类型", "姓名 / 角色", "学号", "专业班级", "指导教师", "完成日期")
ENTERPRISE_FIELDS = ("文档编号", "适用基线", "编写团队", "最后更新", "课程权重")
ALIASES = {
    "姓名/角色": "姓名 / 角色", "岗位": "角色", "班级": "专业班级", "指导老师": "指导教师",
    "工程编号": "文档编号", "计划基线": "适用基线", "需求基线": "适用基线", "版本": "适用基线",
    "编制日期": "最后更新", "更新日期": "最后更新", "课程成绩占比": "课程权重",
    "项目名称": "课题名称", "项目": "课题名称", "title": "标题", "subtitle": "副标题",
}
CHAPTER = r"第\s*([0-9一二三四五六七八九十百]+)\s*章"
SECTION = r"([0-9一二三四五六七八九十百]+)(?:[、.．)]|\s|$)"


def metadata(text, src):
    theme = re.search(r"<!--\s*theme:\s*(academic|enterprise)\s*-->", text, re.I)
    academic = (theme[1].lower() == "academic" if theme else
                any(k in src.stem for k in ("个人实习报告", "个人实习日记")))
    cover = re.search(r"<!--\s*cover\s*[:：](.*?)-->", text, re.S | re.I)
    lines = re.sub(r"<!--\s*(?:theme|cover)\s*[:：].*?-->", "", text, flags=re.S | re.I).splitlines()
    first = next((i for i, s in enumerate(lines) if s.startswith(("# ", "```", "~~~"))), None)
    title = src.stem
    if (first is not None and lines[first].startswith("# ")
            and not re.match(CHAPTER, lines[first][2:])
            and (academic or not re.match(SECTION, lines[first][2:]))):
        title = lines.pop(first)[2:].strip().replace("**", "")
    meta = {"标题": title}
    if academic:
        meta["文档类型"] = next((k for k in ("个人实习报告", "个人实习日记") if k in src.stem), title)
        if "｜" in title:
            meta["副标题"] = title.split("｜", 1)[1]
        if "个人实习报告" in src.stem:
            meta["课题名称"] = title.split("｜")[-1]
    elif version := re.search(r"v\d+(?:\.\d+)+", title):
        meta["适用基线"] = version[0]
    keys = set(ACADEMIC_FIELDS + ENTERPRISE_FIELDS) | set(ALIASES) | {
        "标题", "副标题", "姓名", "角色", "修订历史", "修订记录"}
    labels = "|".join(map(re.escape, sorted(keys, key=len, reverse=True)))
    pattern = re.compile(rf"^({labels})(?:\s*[:：]\s*|\s+)(.*)$")

    def read_fields(line):
        complete = True
        line = re.sub(r"姓名\s*/\s*角色", "姓名/角色", line)
        for part in re.split(r"[|｜;；]|\u3000{2,}|(?<=\])\s+(?=\[学号)|\s+(?=(?:" + labels + r")(?:\s|[:：]))", line):
            part = part.strip().removeprefix("- ").strip()
            if not part:
                continue
            if match := pattern.match(part):
                key = ALIASES.get(match[1], match[1])
                if academic and match[1] == "项目" and "课题名称" in meta:
                    complete = False
                else:
                    meta[key] = match[2].strip()
            elif re.fullmatch(r"\[.*?姓名.*?\]", part):
                meta["姓名"] = part
            elif re.fullmatch(r"\[学号.*?\]", part):
                meta["学号"] = part
            elif academic and (topic := re.search("《(.+?)》", part)):
                meta["课题名称"] = topic[1]
                complete = complete and "·" not in part
            elif academic and re.fullmatch(r"\d{4}\s*年.*日", part):
                meta["完成日期"] = part
            else:
                complete = False
        return complete

    body = []
    for i, raw in enumerate(lines):
        line = raw.strip().replace("**", "").replace("`", "")
        if raw.strip().startswith(("```", "~~~")):
            body.extend(lines[i:])
            break
        if not line or line == "---":
            continue
        if (line.startswith("## ") and "个人实习报告" in src.stem and i < 4
                and not re.match(CHAPTER + "|" + SECTION + "|摘要", line[3:])):
            meta["副标题"] = line[3:]
        elif line.startswith(("#", "|", ">", "!", "[FORMULA", "[SCREENSHOT", "$$", "摘要")):
            body.extend(lines[i:])
            break
        elif line.startswith("扬州大学") or (i < 4 and "smart-lab-harmony" in line
                                            and any(k in src.stem for k in ("校招", "答辩"))):
            meta["副标题"] = line
            if version := re.search(r"v\d+(?:\.\d+)+", line):
                meta["适用基线"] = version[0]
        elif not read_fields(line):
            if i > 10 or len(line) > 140 or "。" in line:
                body.extend(lines[i:])
                break
            body.append(raw)
    if cover:
        content = cover[1].strip()
        if content.startswith("{"):
            for key, value in json.loads(content).items():
                meta[ALIASES.get(key, key)] = str(value)
        else:
            for line in content.splitlines():
                read_fields(line.replace("**", "").replace("`", "").strip())
    meta.setdefault("姓名 / 角色", " / ".join(filter(None, (meta.get("姓名"), meta.get("角色")))))
    if not academic:
        meta.setdefault("副标题", meta.get("课题名称", ""))
    return academic, meta, body


def typeface(item, size, color=INK, bold=False, family=FONT, east=FONT):
    f = item.font
    f.name, f.size, f.bold = family, Pt(size), bold
    f.color.rgb = RGBColor.from_string(color)
    fonts = item._element.get_or_add_rPr().rFonts
    for attr in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme"):
        fonts.attrib.pop(qn("w:"+attr), None)
    fonts.set(qn("w:eastAsia"), east)


def border(p, side, size, color=BLUE):
    props = p._p.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    props.insert_element_before(borders, "w:spacing", "w:ind", "w:jc")
    word_element(borders, side, val="single", sz=size, space=6, color=color)


def edges(props, name, rules):
    borders = word_element(props, name)
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        if side in rules:
            size, color, *style = rules[side]
            word_element(borders, side, val=style[0] if style else "single", sz=size, color=color)
        elif name == "tblBorders":
            word_element(borders, side, val="nil")


def grid(doc, widths, rules=None, padding=(80, 120)):
    table = doc.add_table(rows=0, cols=len(widths))
    table.alignment = 1
    props = table._tbl.tblPr
    total = sum(widths)
    width_prop = props.find(qn("w:tblW"))
    width_prop.set(qn("w:type"), "dxa")
    width_prop.set(qn("w:w"), str(round(total / 635)))
    for col, width in zip(table.columns, widths):
        col.width = round(width)
    table.autofit = False
    edges(props, "tblBorders", rules or {})
    props.find(qn("w:tblLayout")).addprevious(props.find(qn("w:tblBorders")))
    margins = word_element(props, "tblCellMar")
    props.find(qn("w:tblLook")).addprevious(margins)
    for i, side in enumerate(("top", "left", "bottom", "right")):
        word_element(margins, side, w=padding[i % 2], type="dxa")
    return table


def new_row(table, fixed=True, header=False):
    row = table.add_row()
    props = row._tr.get_or_add_trPr()
    if fixed:
        word_element(props, "cantSplit")
    if header:
        word_element(props, "tblHeader")
    cells = row.cells
    for cell in cells:
        fmt = cell.paragraphs[0].paragraph_format
        fmt.space_after = fmt.space_before = Pt(0)
        fmt.line_spacing = 1.17
        fmt.keep_with_next = header
    return cells


def shade(cell, fill):
    word_element(cell._tc.get_or_add_tcPr(), "shd", fill=fill)


def box(doc, fill, rules, width=Mm(160), fixed=True):
    table = grid(doc, [width], rules, (140, 180))
    cell, = new_row(table, fixed)
    shade(cell, fill)
    return cell


class WordReport:
    def __init__(self, academic, meta):
        self.academic = academic
        self.east, self.latin, self.size = ("宋体", ROMAN, 12) if academic else (FONT, "Segoe UI", 10.5)
        self.heading = "黑体" if academic else FONT
        doc = self.doc = Document()
        title = doc.core_properties.title = meta["标题"]
        sec = doc.sections[0]
        sec.page_width, sec.page_height = Mm(210), Mm(297)
        sec.left_margin = sec.right_margin = sec.top_margin = sec.bottom_margin = Mm(25)
        sec.different_first_page_header_footer = True
        normal = doc.styles["Normal"]
        typeface(normal, self.size, INK, False, self.latin, self.east)
        fmt = normal.paragraph_format
        fmt.line_spacing = Pt(22) if academic else 1.35
        fmt.space_before, fmt.space_after = Pt(0), Pt(0 if academic else 5)
        fmt.widow_control = True
        sizes = (16, 14, 12) if academic else (15, 12.5, 11)
        for level, size in enumerate(sizes, 1):
            style = doc.styles[f"Heading {level}"]
            color = INK if level == 1 else BLUE if level == 2 and not academic else "1E293B"
            typeface(style, size, color, True, self.latin, self.heading)
            fmt = style.paragraph_format
            fmt.line_spacing = 1.25
            fmt.space_before, fmt.space_after = Pt(14 if level == 1 else 10), Pt(8)
            fmt.keep_with_next = True
        header = sec.header.paragraphs[0]
        header.alignment = 2
        border(header, "bottom", 4, "CBD5E1")
        self.run(header, title, 8.5, MUTED)
        footer = sec.footer.paragraphs[0]
        footer.alignment = 1
        for label, field in (("第 ", "PAGE"), (" 页 / 共 ", "NUMPAGES"), (" 页", None)):
            self.run(footer, label, 9, MUTED)
            if field:
                word_element(footer._p, "fldSimple", instr=field)
        self.cover(meta)
        doc.add_page_break()
        self.line("目  录", 16, True, east="黑体")
        p = doc.add_paragraph()
        word_element(p.add_run()._r, "fldChar", fldCharType="begin", dirty="true")
        word_element(p.add_run()._r, "instrText").text = r'TOC \o "1-3" \h \z \u'
        word_element(p.add_run()._r, "fldChar", fldCharType="separate")
        self.run(p, "更新目录", 10.5, MUTED)
        word_element(p.add_run()._r, "fldChar", fldCharType="end")
        self.line("（在 Microsoft Word / WPS 中右键目录区域 → 更新域，即可自动刷新精确页码）", 9, color=MUTED)
        doc.add_page_break()

    def run(self, p, text, size=None, color=INK, bold=False, east=None, latin=None):
        run = p.add_run(text)
        typeface(run, size or self.size, color, bold, latin or self.latin, east or self.east)
        return run

    def inline(self, p, text, size=None, bold=False):
        for token in re.split(r"(\*\*.+?\*\*|`[^`]+`|\[[^]]+\]\([^)]+\))", text):
            if not token:
                continue
            if link := re.fullmatch(r"\[([^]]+)\]\(([^)]+)\)", token):
                self.run(p, link[1], size, BLUE, bold)
                self.run(p, " ("+link[2]+")", 8.5, MUTED, latin="Consolas")
            elif token.startswith("**") and token.endswith("**"):
                self.inline(p, token[2:-2], size, True)
            elif token.startswith("`") and token.endswith("`"):
                self.run(p, token[1:-1], size, "1E40AF", bold, latin="Consolas")
            else:
                self.run(p, token, size, bold=bold)

    def line(self, text, size, bold=False, color=INK, east=None, before=0, after=8, align=1):
        p = self.doc.add_paragraph()
        p.alignment = align
        fmt = p.paragraph_format
        fmt.line_spacing = 1.3
        fmt.space_before, fmt.space_after = Pt(before), Pt(after)
        self.run(p, text, size, color, bold, east)
        return p

    def cover(self, meta):
        if self.academic:
            self.line("扬州大学 信息工程学院", 18, True, east="黑体", before=40)
            self.line("电子信息工程专业 · 鸿蒙校内综合实习", 14, True)
        else:
            bar = grid(self.doc, [Mm(160)], padding=(0, 0))
            cell, = new_row(bar)
            shade(cell, BLUE)
            cell.paragraphs[0].paragraph_format.line_spacing = Pt(7)
            self.line("扬州大学 · 电子信息工程 · 工程技术文档", 11, True, BLUE, before=24, align=0)
        self.line(meta["标题"], 22, True, east=self.heading, before=44, after=14, align=int(self.academic))
        if meta.get("副标题"):
            self.line(meta["副标题"], 13, color="475569", align=int(self.academic))
        self.line("", 1, after=30)
        if self.academic:
            fields = ACADEMIC_FIELDS
            table = grid(self.doc, [Mm(34), Mm(105)], padding=(130, 120))
        else:
            fields = list(ENTERPRISE_FIELDS) + [k for k in ("修订历史", "修订记录") if k in meta]
            table = grid(self.doc, [Mm(38), Mm(122)], {"insideH": (5, "FFFFFF")}, (160, 180))
        for key in fields:
            label, value = new_row(table)
            if self.academic:
                edges(value._tc.get_or_add_tcPr(), "tcBorders", {"bottom": (6, "475569")})
                label.paragraphs[0].alignment = value.paragraphs[0].alignment = 1
            else:
                shade(label, "EFF6FF")
                shade(value, "F8FAFC")
            self.run(label.paragraphs[0], key, self.size, INK if self.academic else BLUE, True)
            self.run(value.paragraphs[0], meta.get(key, "" if self.academic else "—"))

    def table(self, rows):
        n = len(rows[0])
        weights = [min(40, max(5, max(len(row[i]) for row in rows)))**.65 for i in range(n)]
        rules = {"top": (12, INK), "bottom": (12, INK)}
        if not self.academic:
            rules["insideH"] = (4, "CBD5E1")
        table = grid(self.doc, [Mm(160)*w/sum(weights) for w in weights], rules)
        for j, values in enumerate(rows):
            for cell, value in zip(new_row(table, header=j == 0), values):
                p = cell.paragraphs[0]
                if not j:
                    edges(cell._tc.get_or_add_tcPr(), "tcBorders", {"bottom": (6, INK)})
                    shade(cell, "F8FAFC" if self.academic else "EFF6FF")
                    p.alignment = 1
                self.inline(p, value, 10.5, j == 0)
        self.doc.add_paragraph().paragraph_format.line_spacing = Pt(3)

    def caption(self, text, above=False):
        p = self.line(text.replace("**", ""), 10.5, above, before=6, after=4 if above else 8)
        p.paragraph_format.keep_with_next = above

    def figure(self, path, caption):
        p = self.doc.add_paragraph()
        p.alignment = 1
        p.paragraph_format.keep_with_next = True
        p.paragraph_format.line_spacing = 1
        p.paragraph_format.space_after = Pt(0)
        with Image.open(path) as im:
            scale = min(Inches(5.7)/im.width, Inches(3.9)/im.height)
            p.add_run().add_picture(str(path), width=int(scale*im.width), height=int(scale*im.height))
        self.caption(caption)

    def screenshot(self, caption, description):
        rules = {s: (8, MUTED, "dashed") for s in ("top", "left", "bottom", "right")}
        cell = box(self.doc, "F8FAFC", rules, Inches(5.5))
        cell._tc.getparent().trHeight_val = Inches(2.4)
        cell.vertical_alignment = 1
        p = cell.paragraphs[0]
        p.alignment = 1
        p.paragraph_format.keep_with_next = True
        p.paragraph_format.space_after = Pt(10)
        self.run(p, "【实拍图占位 · 右键本框或删框插入真实照片】", 11, BLUE, True)
        p = cell.add_paragraph()
        p.alignment = 1
        p.paragraph_format.keep_with_next = True
        self.run(p, description, 10, MUTED)
        self.caption(caption)

    def formula(self, content):
        match = re.search(r"(?:\|\s*|\s+|(?=\\tag))(\([\d.-]+\)|\\tag\{[^}]+\})\s*$", content)
        number = ""
        if match:
            number = re.sub(r"\\tag\{(.*)\}", r"(\1)", match[1])
            content = content[:match.start()].strip()
        left, right = new_row(grid(self.doc, [Mm(136), Mm(24)]))
        p, q = left.paragraphs[0], right.paragraphs[0]
        p.alignment, q.alignment = 1, 2
        self.run(p, content, 11, latin="Cambria Math").italic = True
        self.run(q, number, 10.5, latin=ROMAN)

    def callout(self, text):
        label = text.strip("*").split("】")[0].split("**")[0]
        if re.search("风险|警告|注意|警示|危险", label):
            fill, accent = "FFFBEB", "D97706"
        elif re.search("验证|核验|结果|通过|实测|验收", label):
            fill, accent = "ECFDF5", "059669"
        else:
            fill, accent = "F1F5F9", BLUE
        cell = box(self.doc, fill, {"left": (24, accent)})
        self.inline(cell.paragraphs[0], text)

    def code(self, lines, info, caption):
        marker = r"(?:\/\/|#|--)\s*(代码.*)"
        if m := re.search(marker, info):
            caption = caption or m[1]
        if lines and (m := re.match(marker, lines[0].strip())):
            caption = caption or m[1]
            lines = lines[1:]
        if caption:
            self.caption(caption, True)
        cell = box(self.doc, "F8FAFC", {"left": (16, "94A3B8")}, fixed=len(lines) <= 22)
        digits = max(2, len(str(len(lines))))
        for i, line in enumerate(lines, 1):
            p = cell.add_paragraph() if i > 1 else cell.paragraphs[0]
            p.paragraph_format.line_spacing = 1
            p.paragraph_format.space_after = Pt(0)
            if caption:
                self.run(p, f"{i:0{digits}d} | ", 8.5, MUTED, latin="Consolas")
            self.run(p, line, 8.5, "1E293B", latin="Consolas")

    def heading_line(self, level, title):
        p = self.doc.add_heading(title.replace("**", ""), level)
        if level == 1:
            number = re.match(CHAPTER, title) or (not self.academic and re.match(SECTION, title))
            if number and number[1] not in ("1", "一", "01"):
                p.paragraph_format.page_break_before = True
        if not self.academic and level <= 2:
            border(p, "bottom" if level == 1 else "left", 6 if level == 1 else 18)


FENCE = r"^(`{3,}|~{3,})\s*(.*)"
IMAGE = r"^!\[([^]]*)\]\((.+?\.svg)(?:\s+['\"].*['\"])?\)$"
CAPTION = r"^(图|表|代码)\s*\d+(?:[-.]\d+)*(?:\s|[：:]|$)"


def word_file(src, dest, browser, js):
    academic, meta, lines = metadata(src.read_text("utf-8-sig"), src)
    report = WordReport(academic, meta)
    doc = report.doc
    # A Markdown title moved to the cover leaves ## as the first body level.
    shift = 1
    fence = None
    for raw in lines:
        if fence:
            if raw.strip().startswith(fence):
                fence = None
        elif m := re.match(FENCE, raw.strip()):
            fence = m[1]
        elif raw.startswith("# "):
            shift = 0
            break
    i = count = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line or line == "---":
            continue
        caption = ""
        plain = line.replace("**", "")
        if cap := re.match(CAPTION, plain):
            j = i
            while j < len(lines) and not lines[j].strip():
                j += 1
            following = lines[j].strip() if j < len(lines) else ""
            if cap[1] == "表" and following.startswith("|"):
                report.caption(plain, True)
                continue
            if cap[1] in ("图", "代码") and (re.match(FENCE, following) or re.match(IMAGE, following, re.I)):
                caption, line, i = plain, following, j + 1
        image = None
        if m := re.match(FENCE, line):
            start = i
            while i < len(lines) and not lines[i].strip().startswith(m[1]):
                i += 1
            if i == len(lines):
                raise ValueError(f"Unclosed fence in {src}:{start}")
            code = lines[start:i]
            i += 1
            if m[2].lower().strip() == "mermaid":
                image = browser.diagram("\n".join(code), js)
            else:
                report.code(code, m[2], caption)
        elif m := re.match(IMAGE, line, re.I):
            image = browser.diagram((src.parent / unquote(m[2])).resolve())
            caption = m[1] or caption
        elif m := re.fullmatch(r"\[SCREENSHOT:\s*(.*?)\s*\|\s*(.*?)\]", line):
            report.screenshot(m[1], m[2])
        elif m := re.fullmatch(r"\[FORMULA:\s*(.*?)\]", line):
            report.formula(m[1])
        elif line.startswith("$$"):
            content = line[2:]
            while not content.endswith("$$"):
                if i == len(lines):
                    raise ValueError(f"Unclosed formula in {src}:{i}")
                content += "\n" + lines[i].strip()
                i += 1
            report.formula(content[:-2].strip())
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
            report.table(rows)
        elif m := re.match(r"^(#{1,6})\s+(.+)", line):
            report.heading_line(max(1, min(3, len(m[1])-shift)), m[2])
        elif line.startswith(">"):
            quote = [line[1:].strip()]
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].strip())
                i += 1
            report.callout("\n".join(quote))
        elif re.match(r"^[-*+] ", line):
            report.inline(doc.add_paragraph(style="List Bullet"), line[2:])
        elif re.match(r"^\d+[.)]\s", line):
            report.inline(doc.add_paragraph(), line)
        else:
            p = doc.add_paragraph()
            if academic:
                p.paragraph_format.first_line_indent = Pt(24)
            report.inline(p, line)
        if image:
            count += 1
            j = i
            while j < len(lines) and not lines[j].strip():
                j += 1
            if j < len(lines):
                following = lines[j].strip().replace("**", "")
                if re.match(CAPTION, following) and following.startswith("图") and (
                        not caption or caption == following):
                    caption, i = following, j + 1
            report.figure(image, caption or f"图 {count}")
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
    parser.add_argument("--files", nargs="+", metavar="NAME", help="Deliverable Markdown filenames")
    parser.add_argument("--skip-deck", action="store_true", help="Export only Word documents")
    parser.add_argument("--keep-pngs", type=Path, metavar="DIR", help="Keep rendered diagram PNGs")
    parser.add_argument("--offline", action="store_true", help="Skip Mermaid download")
    parser.add_argument("--trusted-local-only", action="store_true",
                        help="For restricted test hosts only. Disable Chromium sandbox for trusted "
                             "local HTML, block DNS and force Pillow without loading Mermaid JS.")
    args = parser.parse_args()
    out = args.out.expanduser().resolve()
    if out.is_relative_to(ROOT):
        parser.error("Choose an output folder outside the repository")
    sources = sorted((DOCS / "deliverables").glob("*.md"))
    if args.files:
        missing = set(args.files) - {src.name for src in sources}
        if missing:
            parser.error("Unknown deliverables: " + ", ".join(sorted(missing)))
        sources = [src for src in sources if src.name in args.files]
    if not sources:
        parser.error("No Markdown deliverables found")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out, prefix=".office-", ignore_cleanup_errors=True) as folder:
        tmp = Path(folder)
        browser = Browser(tmp)
        if args.keep_pngs:
            browser.keep_pngs = args.keep_pngs.expanduser().resolve()
            browser.keep_pngs.mkdir(parents=True, exist_ok=True)
        js = None
        if args.trusted_local_only:
            print("Warning: Chromium sandbox disabled for trusted local test input only.")
            browser.extra = ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND"]
        elif any(re.search(r"^\s*(?:`{3,}|~{3,})\s*mermaid\s*$", s.read_text("utf-8-sig"), re.M | re.I)
                 for s in sources):
            js = mermaid_js(args.offline, tmp)
        print("SVG:", browser.exe, "Mermaid:", js or "legacy fallback", flush=True)
        files = []
        for src in sources:
            dest = tmp / (src.stem+".docx")
            word_file(src, dest, browser, js)
            files.append(dest)
        src = DOCS / "defense_ppt.html"
        pdf, ppt = tmp / (DECK+".pdf"), tmp / (DECK+".pptx")
        if not args.skip_deck:
            print_pdf(browser, src, pdf)
            presentation(browser, ppt, slide_layout(browser, src))
            files.extend((pdf, ppt))
        for file in files:
            file.replace(out / file.name)
    print("Verified exports in", out)


if __name__ == "__main__":
    main()
