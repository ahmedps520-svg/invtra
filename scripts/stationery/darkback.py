"""The backing painted pieces get on dark paper (public/studio/d/<id>.webp), from the pieces themselves.

A cut-out's white parts are transparent, so on dark paper it is laid on a white silhouette first. The
soft silhouettes in public/studio/s also cover the small gaps between stems, which is invisible on
light paper (they take its colour) but leaves white patches on dark paper. These ones leave gaps open.
Two things tell a gap from a white petal: the paint around it is strong right up to its edge (around a
petal it fades out softly), and it is the green or brown of leaves and stems, not the flower's colour.
usage: darkback.py <repo> [id ...]
"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

INK = 0.05       # less than this is bare paper (or a white petal)
STRONG = 0.27    # paint around a gap is at least this strong
BARE = 0.55      # and this much of a gap has no paint at all

FOLIAGE = 0.22   # share of the paint around a gap that is leaf green or stem brown

# Things, animals and butterflies: their white parts are their own, however hard the lines around them.
SOLID = ("baby-", "balloon-", "brass-lamp", "butterflies", "butterfly-blue", "butterfly-brown", "butterfly-orange", "camel-", "candle-", "cup-", "fan-black",
         "flamingo-", "giraffe", "glass-", "globe", "lantern-", "noah-", "owl-", "pot-", "pram", "rabbit-", "robin", "rocking-", "sheep-", "lamb-", "shell", "stork-",
         "swan-", "swallowtails", "teapot-", "toy-", "trophy-", "birds-yellow", "bird-waxwing", "bird-shrike")
# Every enclosed part is filled, whatever its size.
WHOLE = ("balloon-", "pram", "sheep-")
# Checked by eye. id → [(x, y), ...]: the middle (fractions of the picture) of a part the rule reads wrongly.
KEEP = {  # part of the piece
    "lilyvalley": [(0.242, 0.5), (0.279, 0.59), (0.35, 0.69), (0.51, 0.612), (0.61, 0.5), (0.753, 0.438), (0.64, 0.512), (0.338, 0.59), (0.785, 0.468),
                   (0.302, 0.637), (0.27, 0.497), (0.634, 0.485), (0.537, 0.547), (0.258, 0.456)],
    "lilyvalley-roots": [(0.571, 0.263), (0.592, 0.212), (0.62, 0.167), (0.705, 0.106), (0.634, 0.125)],
    "bouquet-chrys": [(0.605, 0.488), (0.418, 0.285), (0.57, 0.419), (0.46, 0.405), (0.429, 0.449)],
    "clematis-white": [(0.336, 0.525), (0.625, 0.571), (0.649, 0.659)],
}
OPEN = {  # a gap
    "trophy-silver": [(0.151, 0.376)],
    "damask-pinkwhite": [(0.399, 0.406), (0.438, 0.398)],
    "anemone-mix": [(0.445, 0.334)],
    "azalea-pink": [(0.444, 0.291)],
    "cherries-white": [(0.419, 0.124)],
    "chrys-pink": [(0.784, 0.357), (0.851, 0.533)],
    "chrys-purple": [(0.737, 0.411)],
    "rose-bengal": [(0.366, 0.361), (0.307, 0.296), (0.405, 0.734), (0.502, 0.187)],
    "rose-blush": [(0.636, 0.504)],
    "rose-deep": [(0.61, 0.519), (0.5, 0.698), (0.297, 0.473), (0.424, 0.71), (0.652, 0.676)],
    "lavender-pale": [(0.437, 0.446)],
    "lantern-punched": [(0.339, 0.049)],
    "lantern-tin": [(0.307, 0.086), (0.555, 0.579), (0.362, 0.084), (0.557, 0.82), (0.555, 0.345)],
    "rocking-horse": [(0.74, 0.531)],
    "rose-pinkcluster": [(0.224, 0.279), (0.325, 0.296), (0.288, 0.721)],
    "violet-bunch": [(0.628, 0.404)],
    "wild-bouquet": [(0.466, 0.138), (0.31, 0.432), (0.348, 0.383), (0.468, 0.284), (0.289, 0.279), (0.299, 0.325), (0.508, 0.499), (0.461, 0.31)],
}
# Pieces whose gaps still hold a tint of their old paper: how strong paint must be to count as the piece.
TINT = {"rose-deep": 0.16, "owl-horned": 0.24, "basket-hanging": 0.32, "peony-blush": 0.2, "orchid-pink": 0.3, "peacock-branch": 0.1}
# Pieces where every opening is a gap, whatever its colour: how strong the paint around one must be.
LOOSE = {"wreath-flowers": 0.12, "toy-elephant": STRONG}


def foliage(rgb, a):
    """Which pixels are leaf green or stem brown, as printed on white."""
    c = 1 - a[..., None] + a[..., None] * rgb
    hi, lo = c.max(-1), c.min(-1)
    d = np.maximum(hi - lo, 1e-6)
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    hue = np.where(hi == r, ((g - b) / d) % 6, np.where(hi == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    sat = (hi - lo) / np.maximum(hi, 1e-6)
    return ((hue >= 62) & (hue <= 185) & (sat > 0.07)) | ((hue >= 12) & (hue < 62) & (hi < 0.66) & (sat > 0.12))


def backing(k, rgb, a, parts=None):
    """A piece's backing on dark paper (0–1), from its colour and alpha (0–1)."""
    solid_piece = k.startswith(SOLID)
    keep, open_ = KEEP.get(k, ()), OPEN.get(k, ())
    green = foliage(rgb, a)
    h, w = a.shape
    core = a > TINT.get(k, INK)
    strong = LOOSE.get(k, STRONG)
    pad = 12  # so the closing isn't cut at the picture's edge
    m = np.pad(core, pad)
    closed = ndi.binary_closing(m, iterations=4)
    filled = ndi.binary_fill_holes(closed)[pad:-pad, pad:-pad]
    bare = filled & ~core
    lab, n = ndi.label(bare)
    gaps = np.zeros_like(core)
    if n:
        smooth = ndi.gaussian_filter(a, 1.0)
        for i, box in enumerate(ndi.find_objects(lab), 1):
            y0, y1, x0, x1 = max(0, box[0].start - 7), min(h, box[0].stop + 7), max(0, box[1].start - 7), min(w, box[1].stop + 7)
            sl = (slice(y0, y1), slice(x0, x1))
            c = lab[sl] == i
            size = c.sum()
            if size < 12:
                continue
            ring = ndi.binary_dilation(c, iterations=5) & ~ndi.binary_dilation(c, iterations=2) & core[sl]
            hard = ring.any() and np.median(smooth[sl][ring]) > strong and ((a[sl][c] < 0.02).mean() > BARE or k in LOOSE)
            # Wide openings with hard edges are gaps whatever their colour.
            gap = hard and (size > h * w * 0.004 or (k in LOOSE and size > 60) or (not solid_piece and green[sl][ring].mean() > FOLIAGE)) and not k.startswith(WHOLE)
            cy, cx = ndi.center_of_mass(c)
            cx, cy = (cx + x0) / w, (cy + y0) / h
            if any(abs(cx - px) < 0.006 and abs(cy - py) < 0.006 for px, py in keep): gap = False
            if any(abs(cx - px) < 0.006 and abs(cy - py) < 0.006 for px, py in open_): gap = True
            if gap:
                gaps[sl] |= c
            if parts is not None:
                parts.append((round(cx, 3), round(cy, 3), int(size), bool(gap)))
    solid = filled & ~gaps
    body = ndi.gaussian_filter(ndi.binary_erosion(np.pad(solid, 3), iterations=2)[3:-3, 3:-3].astype(np.float32), 0.9)
    # Thin stems are narrower than that edge: strong paint always has its backing.
    paint = np.clip((a - 0.35) / 0.4, 0, 1)
    return np.clip(np.maximum(body, paint * 0.96), 0, 1)


def load(path):
    arr = np.asarray(Image.open(path).convert("RGBA")).astype(np.float32) / 255
    return arr[..., :3], arr[..., 3]


if __name__ == "__main__":
    repo = sys.argv[1]
    pub = os.path.join(repo, "public", "studio")
    os.makedirs(f"{pub}/d", exist_ok=True)
    ids = sys.argv[2:] or sorted(f[:-5] for f in os.listdir(f"{pub}/s") if f.endswith(".webp"))
    for k in ids:
        s = backing(k, *load(f"{pub}/a/{k}.webp"))
        g = np.round(s * 255).astype(np.uint8)
        white = np.full_like(g, 255)
        Image.fromarray(np.dstack([white, white, white, g]), "RGBA").save(f"{pub}/d/{k}.webp", "WEBP", quality=60, alpha_quality=60, method=6)
    print(len(ids), "backings;", round(sum(os.path.getsize(f"{pub}/d/{k}.webp") for k in ids) / 1e6, 2), "MB")
