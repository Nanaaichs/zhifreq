"""Shared deterministic ink sampling and lazy figure gallery for the offline reader."""
import colorsys
import json
import math
import re
from collections import Counter
from bilingual_engine import EXT as EXTERNAL

PARADIGMS = ("phy-chain", "nn-wfm-arch", "scene-25d", "grid-frame", "constellation-mech",
             "waterfall-bound", "spectrum-heatmap", "generalization-bar", "pareto-ablation",
             "tracking-drift")
FAMILIES = ("ieee-blue", "cyan-teal", "amber-coral", "violet-magenta", "emerald-olive",
            "multi-spectrum", "mono-slate")
TIERS = ("ieee_flagship", "ieee_journal_mag", "preprint", "standard_3gpp")


def lab(pixel):
    # D65, CIE 1976. Only evaluate the small set of occupied swatch candidates.
    r, g, b = (x / 12.92 if x <= .04045 else ((x+.055)/1.055)**2.4 for x in (v/255 for v in pixel))
    def f(t):
        return t**(1/3) if t > (6/29)**3 else 841*t/108+4/29
    x = f((.4124564*r+.3575761*g+.1804375*b)/.95047)
    y = f(.2126729*r+.7151522*g+.072175*b)
    z = f((.0193339*r+.119192*g+.9503041*b)/1.08883)
    return 116*y-16, 500*(x-y), 200*(y-z)


def hue_group(rgb):
    h = 360*colorsys.rgb_to_hsv(*rgb)[0]
    if h < 58 or h >= 338:
        return "amber-coral"
    if h < 158:
        return "emerald-olive"
    if h < 202:
        return "cyan-teal"
    return "ieee-blue" if h < 253 else "violet-magenta"


def swatches(counts, mono):
    # Reduce antialiasing noise without inventing RGB centroids. For each bin keep
    # its most frequent real pixel, then choose weighted farthest points in Lab.
    mass, reps = Counter(), {}
    for rgb, count in counts.items():
        key = tuple(c >> 4 for c in rgb)
        mass[key] += count
        reps[key] = max(reps.get(key, (0, rgb)), (count, rgb))
    def weight(key):
        rgb = reps[key][1]
        return mass[key] * (1 if mono else (max(rgb)-min(rgb)) / 255)
    keys = sorted(mass, key=lambda k: (-weight(k), k))[:384]
    pool = [(reps[k][1], lab(reps[k][1]), weight(k)) for k in keys]
    colors = []
    distance = [1e6] * len(pool)
    for _ in range(min(5, len(pool))):
        scores = [min(d, 10000)*w**.52 for d, (_, _, w) in zip(distance, pool)]
        well_separated = [i for i, d in enumerate(distance) if d >= 12**2]
        j = max(well_separated or range(len(pool)), key=scores.__getitem__)
        rgb, (a,b,c), _ = pool[j]
        colors.append(rgb)
        for i, (_, (x,y,z), _) in enumerate(pool):
            distance[i] = min(distance[i], (x-a)**2+(y-b)**2+(z-c)**2)
    # Few-color line art may genuinely have only one or two ink values.
    if len(colors) < 5:
        colors.extend(c for c, _ in sorted(counts.items(), key=lambda e: (-e[1],e[0]))
                      if c not in colors and len(colors) < 5)
    return ["#%02X%02X%02X" % colors[i % len(colors)] for i in range(5)]


def measure(path, native=False):
    try:
        from PIL import Image, ImageChops
    except ImportError:
        return measure_pdf_image(path)
    with Image.open(path) as im:
        if "A" in im.getbands() or "transparency" in im.info:
            rgba = im.convert("RGBA")
            im = Image.new("RGB", rgba.size, "white")
            im.paste(rgba, mask=rgba.getchannel("A"))
        else:
            im = im.convert("RGB")
        w,h = im.size
        white = im.convert("L").histogram()[255]/(w*h)
        if w < 220 or h < 120 or white > .985:
            raise ValueError("图片未通过尺寸或空白率检查")
        if native:
            # Office diagrams use LCD subpixel text. Only sample the middle of
            # horizontal runs, keeping exact source colors rather than blurring.
            diff = ImageChops.difference(im, ImageChops.offset(im,1,0))
            r,g,b = diff.split()
            mask = ImageChops.lighter(ImageChops.lighter(r,g),b).point(lambda t:255 if t>6 else 0)
            mask = ImageChops.lighter(mask,ImageChops.offset(mask,-1,0))
            # Preserve neutral levels even if they occur only along stroke edges.
            r,g,b = im.split()
            chroma_map = ImageChops.subtract(ImageChops.lighter(ImageChops.lighter(r,g),b),
                                             ImageChops.darker(ImageChops.darker(r,g),b))
            im.paste("white",mask=ImageChops.darker(mask,chroma_map.point(lambda c:255 if c>=18 else 0)))
        scale = max(1, math.sqrt(w*h/180000))
        sample = im.resize((int(w/scale),int(h/scale)), Image.Resampling.NEAREST) if scale > 1 else im
        return _colors(sample.getcolors(sample.width*sample.height), w, h, white)


def _colors(samples, w, h, white):
    ink, gray, families = {}, {}, Counter()
    for count, rgb in samples:
        hi, lo = max(rgb), min(rgb)
        chroma = hi-lo
        if chroma >= 18 and chroma >= .12*hi and hi >= 45:
            ink[rgb] = count
            families[hue_group(rgb)] += count * chroma
        elif hi < 226 and chroma < 18:
            gray[rgb] = count
    mono = not ink or (gray and sum(ink.values()) < min(20, .005*sum(gray.values())))
    if mono and not gray:
        raise ValueError("没有可测量的图墨")
    if mono:
        family = "mono-slate"
    else:
        total = sum(families.values())
        family, dominant = families.most_common(1)[0]
        if dominant/total < .59 and sum(v >= .08*total for v in families.values()) >= 3:
            family = "multi-spectrum"
    palette = swatches(gray if mono else ink, mono)
    return dict(width=w,height=h,aspect_ratio=round(w/h,5),white_fraction=round(white,6),
                palette=palette, distinct_swatches=len(set(palette)),color_family=family)


def infer_paradigm(caption):
    for i, pattern in (
        (7, r"bar chart|box.?plot|radar chart"),
        (6, r"heat.?map|scatter|range.doppler|confusion matrix|spectrum|spectrogram|constellation diagram"),
        (8, r"ablation|trade.?off|complexity|pareto|latency"),
        (9, r"tracking|trajectory|versus time|vs\.? time|drift|aging"),
        (5, r"\b(?:[bn]?[mr]?mse|ber|bler|snr|cdf|sinr|ser|rmse|crb|rate|versus|vs)\b|performance|probability"),
        (3, r"resource grid|pilot pattern|frame structure|time.frequency|slot format"),
        (1, r"neural|transformer|learning|cnn|resnet|foundation model|encoder|decoder|attention"),
        (2, r"scenario|geometry|deployment|layout|satellite|vehicular|bistatic"),
        (4, r"geometric|transform|mechanism|orbit|manifold|rotation")):
        if re.search(pattern, caption, re.I):
            return PARADIGMS[i]
    return PARADIGMS[0]


def layout(row, paradigm, multi=False):
    row.update(paradigm=paradigm, section="hero" if paradigm in PARADIGMS[:5] else "results",
               column_spec="single_col" if row["width_pt"] <= 275 else "double_col",
               is_multipanel=bool(multi or re.search(r"\(a\).*\(b\)",row["caption_en"],re.I)))
    return row


SAFE_FILE = re.compile(r"/data/gallery_figures/([a-z0-9_]+)/fig\d+(?:[.-]\d+)*\.png")
def stamp(path):
    stat = path.stat()
    return [stat.st_mtime_ns,stat.st_size]


def external_rows(work, folder):
    from bilingual_engine import encode, protected
    name = protected(folder / "figure_cache.json")
    try:
        cache = json.loads(name.read_bytes()) if name.is_file() else {}
    except (ValueError,OSError):
        cache = {}
    previous = cache.get("samples", {}) if isinstance(cache,dict) and cache.get("version")==1 else {}
    samples = {}
    rows = []
    edition = work.load(folder.name)
    meta = edition["meta"]
    for section in edition["sections"]:
        for b in section["blocks"]:
            if b["kind"] != "figure":
                continue
            url = b["img_url"]
            if not re.fullmatch(r"/api/bilingual/assets/"+folder.name+r"/crops/fig\d+[a-z]?\d*\.png",url):
                continue
            path = work.asset(url)
            sig = stamp(path)
            hit = previous.get(url)
            if not isinstance(hit,dict) or hit.get("stamp") != sig:
                try:
                    metrics = measure_pdf_image(path)
                except ValueError:
                    # Avoid re-decoding known thumbnails and nearly white crops on each checkpoint.
                    metrics = None
                hit = {"stamp":sig,"metrics":metrics}
            samples[url] = hit
            if not hit["metrics"]:
                continue
            metrics = hit["metrics"]
            caption = " ".join((b.get("caption_en") or b.get("source_text") or b["label"]).split())
            zh = " ".join((b.get("caption_zh") or "").split())
            num = str(b["fig_num"])
            ident = folder.name
            rec = dict(id=ident+"__"+path.stem,doc_id=ident,fig_num=num,label=b["label"],page=b["page"],
                       img_url=url,caption_en=caption,caption_zh=zh or "图 "+num+"（中文图注待译）",
                       caption_status="translated" if zh else "pending",domain="external",subtrack="external",
                       title_en=meta.get("title_en") or ident,title_zh=meta.get("title_zh") or "",
                       year=meta.get("year"),team_label="外部书架",venue=meta.get("venue") or "外部 PDF",
                       venue_tier="external",dpi=240,width_pt=metrics["width"]*72/240,**metrics)
            rows.append(layout(rec,infer_paradigm(caption)))
    result = dict(version=1,samples=samples,figures=rows)
    if result != cache:
        work.writer(name,encode(result))
    return rows


class Gallery:
    """Load only on demand. Share the Workshop lock with edition commits and deletion."""
    def __init__(self,work,index,compress):
        self.work,self.index,self.compress = work,index,compress
        self.base = self.response = self.version = None
        self.paths = {}
        self.ids = set()

    def builtin(self):
        if self.base is None:
            data = json.loads(self.index.read_bytes())
            self.paths = {r["img_url"]:(r["doc_id"],r["page"]) for r in data["figures"]}
            self.base = data
        return self.base

    def file(self,url):
        with self.work.lock:
            if not SAFE_FILE.fullmatch(url):
                raise FileNotFoundError
            self.builtin()
            path = self.index.parent / url[6:]
            if url not in self.paths or path.resolve()!=path or not path.is_file():
                raise FileNotFoundError
            return path

    def agrees(self,path,doc,page):
        try:
            self.file(path)
        except FileNotFoundError:
            return False
        return self.paths[path]==(doc,page)

    def snapshot(self):
        with self.work.lock:
            base = self.builtin()
            folders = []
            version = []
            for f in sorted(self.work.base.glob("*")):
                if not EXTERNAL.fullmatch(f.name) or f.resolve()!=f:
                    continue
                path = f / "edition.json"
                if path.is_file() and path.resolve()==path:
                    folders.append(f)
                    version.append((f.name,stamp(path),[stamp(p) for p in sorted((f/"crops").glob("fig*.png"))
                                                       if p.resolve()==p]))
            if self.version != version:
                rows = list(base["figures"])
                failed = []
                for folder in folders:
                    try:
                        rows.extend(external_rows(self.work,folder))
                    except (OSError,ValueError,KeyError,TypeError):
                        failed.append(folder.name)
                data = dict(base,figures=rows,external_errors=failed)
                self.response = self.compress(data)
                self.ids = {r["id"] for r in rows}
                self.version = version if not failed else None
            return self.response

    def validate_saved(self,saved,check_text):
        if not isinstance(saved,list) or len(saved)>4096:
            raise ValueError("作图收藏应为不超过 4096 个条目的列表。")
        if not saved:
            return
        self.snapshot()
        seen = set()
        for item in saved:
            row = {"id":item} if isinstance(item,str) else item
            if not isinstance(row,dict) or set(row)-{"id","group","note"}:
                raise ValueError("收藏字段无效。")
            key = row.get("id")
            if not isinstance(key,str) or key not in self.ids or key in seen:
                raise ValueError("画廊图号无效或重复。")
            seen.add(key)
            for field,limit in (("group",80),("note",2000)):
                if field in row:
                    check_text(row,field,limit)
                    if re.search(r"[\x00-\x1f\x7f]|<[^>]*>",row[field]):
                        raise ValueError("收藏分组及备注仅接受单行纯文本。")



def measure_pdf_image(path):
    """Sample the existing PNG without a desktop imaging dependency."""
    import fitz
    pix = fitz.Pixmap(str(path))
    if pix.alpha:
        pix = fitz.Pixmap(pix, 0)
    if pix.n != 3:
        pix = fitz.Pixmap(fitz.csRGB, pix)
    w, h = pix.width, pix.height
    raw = pix.samples
    step = max(1, (w*h)//180000)
    counts = Counter(zip(raw[::3*step], raw[1::3*step], raw[2::3*step]))
    white = counts[(255, 255, 255)] / sum(counts.values())
    if w < 220 or h < 120 or white > .985:
        raise ValueError("图片未通过尺寸或空白率检查")
    return _colors(((n, rgb) for rgb, n in counts.items()), w, h, white)
