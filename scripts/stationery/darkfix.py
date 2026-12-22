"""Repair the finished pictures of the designs on dark paper (public/stationery) without their full-size
sources: the white paper that showed between stems becomes the card's own paper.
Each design is recomposed from its Studio template twice, once with compose.py's old silhouettes and once
with the tighter ones from darkback.py, and only the pixels that differ are replaced in the picture.
Running it again changes next to nothing. After changing the pictures bump ART_VERSION in src/lib/themes/stationery.ts.
usage: darkfix.py <repo> <outdir> [--part i/n] [--check] [key ...]   (outdir may be <repo>/public/stationery)"""
import argparse, json, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ap = argparse.ArgumentParser()
ap.add_argument("repo"); ap.add_argument("out"); ap.add_argument("keys", nargs="*")
ap.add_argument("--part", default="0/1"); ap.add_argument("--check", action="store_true", help="print how close the recomposed card is to the picture")
A = ap.parse_args()
PUB = f"{A.repo}/public"
W, H = 1080, 1350
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)


def rgb(h):
    h = h.lstrip("#"); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def paper_of(t):
    """compose.py's paper and washes."""
    rng = np.random.default_rng(7)
    p = t["paper"]
    def noise(scale, amp):
        n = rng.standard_normal((H // scale + 2, W // scale + 2)).astype(np.float32)
        return np.asarray(Image.fromarray(n).resize((W, H), Image.BICUBIC)) * amp
    k = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
    paper = np.broadcast_to(rgb(p["c"]) * (1 - k) + rgb(p["c2"]) * k, (H, W, 3)).copy()
    fib = ndi.gaussian_filter(noise(40, 1) + noise(9, 0.6), 2); fib = fib / (np.abs(fib).max() + 1e-6)
    grain = ndi.gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), 0.6); grain /= grain.std() + 1e-6
    paper *= 1 + p["m"] * fib[..., None] + p["g"] * grain[..., None]
    r = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
    paper *= 1 - p["vig"] * np.clip(r - 0.55, 0, 1)[..., None] ** 1.6
    paper = np.clip(paper, 0, 1)
    for w in t["washes"]:
        d = np.sqrt(((xx - w["x"]) / (w["r"] * w["sx"])) ** 2 + ((yy - w["y"]) / (w["r"] * w["sy"])) ** 2)
        m = np.clip(1 - (d + (noise(18, 0.35) + noise(5, 0.12)) * 0.6), 0, 1) ** 1.4 * w["o"]
        paper = 1 - (1 - paper) * (1 - m[..., None] * rgb(w["c"])) if w["glow"] else paper * (1 - m[..., None] * (1 - rgb(w["c"])))
    return paper


def frames(t, out):
    for fr in t["frames"]:
        S = 3
        m = Image.new("L", (W * S, H * S), 0); d = ImageDraw.Draw(m)
        ins, lw = fr.get("inset", 0) * S, max(1, round(fr.get("width", 1.5) * S))
        if fr["type"] == "rect": d.rectangle([ins, ins, W * S - ins, H * S - ins], outline=255, width=lw)
        elif fr["type"] == "round": d.rounded_rectangle([ins, ins, W * S - ins, H * S - ins], radius=fr.get("radius", 30) * S, outline=255, width=lw)
        elif fr["type"] == "arch":
            x0, x1, y1 = ins, W * S - ins, H * S - ins; rr = (x1 - x0) / 2; top = fr.get("top", 60) * S
            d.arc([x0, top, x1, top + 2 * rr], 180, 360, fill=255, width=lw)
            for a, b in (((x0, top + rr), (x0, y1)), ((x1, top + rr), (x1, y1)), ((x0, y1), (x1, y1))): d.line([a, b], fill=255, width=lw)
        elif fr["type"] == "oval":
            cx, cy, rx, ry = [fr[k] * S for k in ("cx", "cy", "rx", "ry")]; d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], outline=255, width=lw)
        a = (np.asarray(m.resize((W, H), Image.LANCZOS)).astype(np.float32) / 255 * fr.get("opacity", 0.9))[..., None]
        if fr.get("foil") == "gold":
            g = (xx + yy * 0.6) / (W + H * 0.6) * 6 % 2
            col = np.stack([np.interp(g, [0, 0.5, 1, 1.5, 2], [u, v, w, v, u]) for u, v, w in zip(rgb("#A9874E"), rgb("#E3CC92"), rgb("#C7A465"))], -1).astype(np.float32)
        else: col = rgb(fr.get("color", "#B08D57"))
        out = out * (1 - a) + col * a
    return out


def layer(L):
    """The piece as it sits on the card: position, colour, alpha and (painted pieces) its new backing."""
    im = Image.open(f"{PUB}/studio/a/{L['a']}.webp").convert("RGBA")
    bands = [im]
    if L["b"] != "n": bands.append(Image.open(f"{PUB}/studio/d/{L['a']}.webp").convert("RGBA").getchannel("A"))
    done = []
    for b in bands:
        if L.get("c"):
            x0, y0, x1, y1 = L["c"]; w0, h0 = b.size
            b = b.crop((int(x0 * w0), int(y0 * h0), int(x1 * w0), int(y1 * h0)))
            if b.mode == "RGBA":
                ca = np.asarray(b).astype(np.float32); hh, ww = ca.shape[:2]; f = max(8, int(min(hh, ww) * 0.08)); ramp = np.ones((hh, ww), np.float32)
                if x0 > 0: ramp[:, :f] *= np.linspace(0, 1, f)[None, :]
                if x1 < 1: ramp[:, -f:] *= np.linspace(1, 0, f)[None, :]
                if y0 > 0: ramp[:f, :] *= np.linspace(0, 1, f)[:, None]
                if y1 < 1: ramp[-f:, :] *= np.linspace(1, 0, f)[:, None]
                ca[..., 3] *= ramp; b = Image.fromarray(ca.round().astype(np.uint8), "RGBA")
        if L.get("fx"): b = b.transpose(Image.FLIP_LEFT_RIGHT)
        if L.get("fy"): b = b.transpose(Image.FLIP_TOP_BOTTOM)
        b = b.resize((max(1, round(L["w"])), max(1, round(L["h"]))), Image.LANCZOS)
        if L["r"]: b = b.rotate(-L["r"], resample=Image.BICUBIC, expand=True)
        done.append(np.asarray(b).astype(np.float32) / 255)
    arr = done[0]; h, w = arr.shape[:2]
    X, Y = round(L["x"] + L["w"] / 2 - w / 2), round(L["y"] + L["h"] / 2 - h / 2)
    x0, y0, x1, y1 = max(0, X), max(0, Y), min(W, X + w), min(H, Y + h)
    if x1 <= x0 or y1 <= y0: return None
    ss = (slice(y0 - Y, y1 - Y), slice(x0 - X, x1 - X))
    return (slice(y0, y1), slice(x0, x1)), arr[ss][..., :3], arr[ss][..., 3] * L.get("o", 1), done[1][ss] if len(done) > 1 else None


def silhouettes(al, back, o):
    """compose.py's silhouette on dark paper, and the new one kept inside the same outline."""
    m = ndi.binary_closing(al > 0.1, iterations=3); filled = ndi.binary_fill_holes(m)
    lab, n = ndi.label(filled & ~m); old = filled.copy()
    if n: old &= ~np.isin(lab, np.where(ndi.sum(np.ones_like(lab), lab, index=np.arange(1, n + 1)) > 900)[0] + 1)
    soft = lambda x: ndi.gaussian_filter(ndi.binary_erosion(x, iterations=2).astype(np.float32), 0.9)
    outline = ndi.gaussian_filter(ndi.binary_dilation(filled, iterations=1).astype(np.float32), 0.9)
    return soft(old) * o, np.minimum(back, outline) * o


def fix(key):
    t = json.load(open(f"{PUB}/studio/templates/{key}.json"))
    pic = Image.open(f"{PUB}/stationery/{key}.jpg"); jpg = np.asarray(pic.convert("RGB")).astype(np.float32) / 255
    base = frames(t, paper_of(t)); old, new = base.copy(), base.copy()
    for L in t["layers"]:
        got = layer(L)
        if not got: continue
        sl, col, al, back = got; a3 = al[..., None]
        if back is None:
            for o in (old, new): o[sl] = o[sl] * (1 - a3) + col * a3
            continue
        printed = 1 - a3 + a3 * col
        for o, s in zip((old, new), silhouettes(al, back, L.get("o", 1))):
            s = s[..., None]
            o[sl] = o[sl] * (1 - s) + (printed if L["b"] == "l" else base[sl] * printed) * s
    d = np.abs(new - old).max(-1)
    # Where the two cards differ, with a soft rim so the picture's own pixels run into the new ones.
    w = np.clip((ndi.gaussian_filter(ndi.maximum_filter(d, 3), 0.8) - 0.05) / 0.13, 0, 1)[..., None]
    out = np.clip(jpg * (1 - w) + new * w, 0, 1)
    if A.check:
        same = d < 0.01
        print(key, "off by", round(float(np.abs(old - jpg).mean() * 255), 2), "| untouched areas", round(float(np.abs(old - jpg)[same].mean() * 255), 2), "| changed", round(float((w > 0.02).mean() * 100), 2), "%")
    img = Image.fromarray((out * 255).round().astype(np.uint8), "RGB")
    os.makedirs(f"{A.out}/thumb", exist_ok=True)
    # The picture's own quantisation, so everything outside those areas comes out as it was.
    img.save(f"{A.out}/{key}.jpg", qtables=pic.quantization, subsampling="4:2:0", optimize=True, progressive=True)
    img.resize((360, 450), Image.LANCZOS).save(f"{A.out}/thumb/{key}.jpg", quality=78, optimize=True, progressive=True)


if __name__ == "__main__":
    keys = A.keys or sorted(f[:-5] for f in os.listdir(f"{PUB}/studio/templates") if any(L["b"] == "l" for L in json.load(open(f"{PUB}/studio/templates/{f}"))["layers"]))
    i, n = map(int, A.part.split("/"))
    for k in keys[i::n]: fix(k)
    print(len(keys[i::n]), "cards")
