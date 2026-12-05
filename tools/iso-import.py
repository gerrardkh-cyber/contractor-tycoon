#!/usr/bin/env python3
"""Turn a set of magenta-backed isometric renders into aligned game webp files.

Order 012 §2. One building is one picture per stage, rendered on a magenta
backdrop with a purple drop shadow. This script does the four jobs that stand
between the render and the game, and it does them the same way for every
building, so the next one needs no new code:

  1. key out the backdrop by hue, so the shadow goes with it whatever its
     brightness, while purple things standing on the lot survive;
  2. keep only the region that reaches the image border, so a flower bed
     inside the lot is never mistaken for backdrop;
  3. take the magenta out of the soft edge the renderer left behind;
  4. take the backdrop's reflected magenta out of the body of the picture,
     where it turns white housewrap lavender and grey siding pink;
  5. put back any pocket that step 2 and step 3 between them punched out of
     the ground itself, which the sky must never show through;
  6. measure the lot in every stage, scale and shift each one onto the
     reference stage, then crop all of them with one shared rectangle.

The renders themselves live outside the repository, under
~/contractor-tycoon-art/ (order 013 §1). Run this from the repository root:

    python3 tools/iso-import.py                      # uses the manifest's paths
    python3 tools/iso-import.py --source <folder>    # or point it somewhere

The sources are never written to. Every setting and every number measured is
written back into tools/iso-manifest.json, which also records where each
render was downloaded from and its checksum, so a machine that has none of
them can fetch the five files and arrive at byte-identical output.

Needs Pillow and numpy; neither is a dependency of the game itself.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import deque
from dataclasses import dataclass, asdict
from pathlib import Path

import numpy as np
import PIL.features
from PIL import Image

# ---------------------------------------------------------------------------
# Keying
# ---------------------------------------------------------------------------

# The backdrop measured off the renders: hue 300 deg, saturation above 0.85,
# brightness anywhere from 1.0 (open backdrop) down to 0.45 (deep shadow).
# The soil's darkest tones sit at hue 330 with saturation near 0.5, so a window
# this tight separates the two without touching the lot.
HUE_LO = 286.0
HUE_HI = 318.0
SAT_MIN = 0.72
VAL_MIN = 0.10

# How far past the keyed region the magenta bleed reaches, in source pixels.
FRINGE_RADIUS = 4
# How far out a fringe pixel looks to find the backdrop colour behind it.
BACKDROP_RADIUS = 12
# Below this coverage the colour correction is skipped: the pixel is so nearly
# gone that dividing by its own alpha only amplifies noise.
MIN_ALPHA_FOR_UNMIX = 0.15
# How far a pocket's hue may wander and still count as the backdrop itself.
POCKET_HUE_SPREAD = 8.0


def to_hsv(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Hue in degrees, saturation and value in 0..1, for an HxWx3 uint8 array."""
    f = rgb.astype(np.float32) / 255.0
    mx = f.max(2)
    mn = f.min(2)
    span = mx - mn
    safe = np.where(span == 0, 1.0, span)
    r, g, b = f[:, :, 0], f[:, :, 1], f[:, :, 2]
    hue = np.where(
        mx == r,
        ((g - b) / safe) % 6.0,
        np.where(mx == g, (b - r) / safe + 2.0, (r - g) / safe + 4.0),
    ) * 60.0
    hue = np.where(span == 0, 0.0, hue) % 360.0
    sat = np.where(mx == 0, 0.0, span / np.where(mx == 0, 1.0, mx))
    return hue, sat, mx


def backdrop_mask(rgb: np.ndarray) -> np.ndarray:
    """Every pixel whose colour is backdrop magenta, lit or in shadow."""
    hue, sat, val = to_hsv(rgb)
    return (hue >= HUE_LO) & (hue <= HUE_HI) & (sat >= SAT_MIN) & (val >= VAL_MIN)


def reaching_the_border(mask: np.ndarray) -> np.ndarray:
    """The part of `mask` joined to the image border, by a scanline flood fill.

    Four-connected on purpose: a diagonal touch is not a way through, so the
    fill cannot slip between two beams into a pocket it should leave alone.
    """
    height, width = mask.shape
    filled = np.zeros_like(mask)
    stack: deque[tuple[int, int]] = deque()

    def seed_row(y: int) -> None:
        for x in np.flatnonzero(mask[y]):
            stack.append((int(x), y))

    def seed_col(x: int) -> None:
        for y in np.flatnonzero(mask[:, x]):
            stack.append((x, int(y)))

    seed_row(0)
    seed_row(height - 1)
    seed_col(0)
    seed_col(width - 1)

    while stack:
        x, y = stack.pop()
        if filled[y, x] or not mask[y, x]:
            continue

        # Widen to the whole run of unfilled mask around x, in one numpy pass.
        open_run = mask[y] & ~filled[y]
        blocked = ~open_run
        before = np.flatnonzero(blocked[:x])
        left = int(before[-1]) + 1 if before.size else 0
        after = np.flatnonzero(blocked[x + 1:])
        right = x + int(after[0]) if after.size else width - 1
        filled[y, left:right + 1] = True

        for near in (y - 1, y + 1):
            if not 0 <= near < height:
                continue
            run = mask[near, left:right + 1] & ~filled[near, left:right + 1]
            hits = np.flatnonzero(run)
            if hits.size == 0:
                continue
            starts = hits[np.concatenate(([True], np.diff(hits) > 1))]
            for start in starts:
                stack.append((left + int(start), near))

    return filled


def components(mask: np.ndarray):
    """Every four-connected island in `mask`, as its own boolean array."""
    height, width = mask.shape
    seen = np.zeros_like(mask)
    for start_y, start_x in zip(*np.nonzero(mask)):
        if seen[start_y, start_x]:
            continue
        island = np.zeros_like(mask)
        stack: deque[tuple[int, int]] = deque([(int(start_x), int(start_y))])
        while stack:
            x, y = stack.pop()
            if seen[y, x] or not mask[y, x]:
                continue
            open_run = mask[y] & ~seen[y]
            blocked = ~open_run
            before = np.flatnonzero(blocked[:x])
            left = int(before[-1]) + 1 if before.size else 0
            after = np.flatnonzero(blocked[x + 1:])
            right = x + int(after[0]) if after.size else width - 1
            seen[y, left:right + 1] = True
            island[y, left:right + 1] = True
            for near in (y - 1, y + 1):
                if not 0 <= near < height:
                    continue
                run = mask[near, left:right + 1] & ~seen[near, left:right + 1]
                hits = np.flatnonzero(run)
                if hits.size == 0:
                    continue
                for begin in hits[np.concatenate(([True], np.diff(hits) > 1))]:
                    stack.append((left + int(begin), near))
        yield island


def backdrop_seen_through(rgb: np.ndarray, enclosed: np.ndarray) -> np.ndarray:
    """Enclosed pockets that are the backdrop itself, seen through the building.

    A frame has gaps: between two rafters, between two studs, between scaffold
    tubes. Those pockets never touch the image border, yet they are backdrop and
    have to go, or stage 2 ships with magenta in its roof. A pocket only counts
    when its own average colour is backdrop and its hue barely varies, which is
    true of the backdrop and of nothing growing on the lot - the lavender and
    the pink flowers are too pale to enter the candidate mask at all.
    """
    hue, _, _ = to_hsv(rgb)
    out = np.zeros_like(enclosed)
    for island in components(enclosed):
        average = rgb[island].mean(0).reshape(1, 1, 3).astype(np.uint8)
        if not backdrop_mask(average)[0, 0]:
            continue
        spread = hue[island]
        centred = (spread - spread.mean() + 180.0) % 360.0 - 180.0
        if centred.std() > POCKET_HUE_SPREAD:
            continue
        out |= island
    return out


def inside_the_lot(body: np.ndarray) -> np.ndarray:
    """The band of the frame where the silhouette can only be the ground.

    Order 014 §0. In this projection the ground block is wider than anything
    standing on it and reaches lower than all of it, so the picture's widest
    row carries the lot's two side corners, and under that row there is soil
    and nothing else: the prism's two visible faces, running down to the near
    corner. A gap between two rafters cannot be down there, which is what
    makes the rule safe - a pocket that lies wholly under that row is a hole
    in the ground, not a view of the sky.
    """
    height, width = body.shape
    left = np.argmax(body, axis=1)
    right = width - 1 - np.argmax(body[:, ::-1], axis=1)
    extent = np.where(body.any(1), right - left, -1)
    widest = extent.max()
    # The same median as measure_lot uses, and for the same reason: one stray
    # pixel must not be allowed to decide where the shoulder of the lot is.
    shoulder = int(np.median(np.flatnonzero(extent >= widest - 2)))
    region = np.zeros_like(body)
    region[shoulder + 1:] = True
    return region


def holes_in_the_lot(pockets: np.ndarray, region: np.ndarray) -> np.ndarray:
    """The pockets that lie wholly inside `region`, kept whole.

    Whole on purpose: half a pocket cleared and half left standing would put a
    hard edge through the middle of a shadow, which reads worse than either.
    """
    out = np.zeros_like(pockets)
    for island in components(pockets):
        if (island & ~region).any():
            continue
        out |= island
    return out


def dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    """Square dilation, done as two cheap one-dimensional passes."""
    out = mask
    for axis in (0, 1):
        grown = out.copy()
        for step in range(1, radius + 1):
            grown |= np.roll(out, step, axis=axis)
            grown |= np.roll(out, -step, axis=axis)
        out = grown
    return out


def box_mean(values: np.ndarray, weights: np.ndarray, radius: int) -> np.ndarray:
    """Weighted mean of `values` over a square window, via summed-area tables.

    The tables are built in float64. Over a 2048px frame a running total of
    squared brightness reaches 1e11, and a window is the difference of two
    neighbouring totals: in float32 that subtraction throws away everything
    the window was supposed to measure. Measured on stage 3, it moved the
    despill decision on one pixel in 700, some of them the whole way.
    """

    def windowed(a: np.ndarray) -> np.ndarray:
        pad = np.pad(a.astype(np.float64), ((1, 0), (1, 0)), mode='constant')
        table = pad.cumsum(0).cumsum(1)
        h, w = a.shape
        ys = np.arange(h)
        xs = np.arange(w)
        y0 = np.clip(ys - radius, 0, h)[:, None]
        y1 = np.clip(ys + radius + 1, 0, h)[:, None]
        x0 = np.clip(xs - radius, 0, w)[None, :]
        x1 = np.clip(xs + radius + 1, 0, w)[None, :]
        return table[y1, x1] - table[y0, x1] - table[y1, x0] + table[y0, x0]

    total = windowed(values * weights)
    count = windowed(weights)
    return total / np.maximum(count, 1e-6), count


def key_out_backdrop(
    rgb: np.ndarray,
    through: bool = True,
    fill_lot: bool = True,
) -> tuple[np.ndarray, np.ndarray, dict[str, float]]:
    """RGBA with the backdrop and its shadow gone and the edge bleed undone.

    Also returns the pixels put back into the ground, which the despill pass
    needs: they are backdrop colour sitting inside the lot, so they are
    corrected whatever the two readings over there would otherwise say.
    """
    candidate = backdrop_mask(rgb)
    reached = reaching_the_border(candidate)
    enclosed = candidate & ~reached
    pockets = backdrop_seen_through(rgb, enclosed) if through else np.zeros_like(enclosed)

    # Order 014 §0. A dark crevice in the soil reads as backdrop magenta to the
    # keyer, and clearing it opened the sky under the near corner of the lot.
    # The pockets inside the lot keep their own colour; the fringe band is
    # measured after they are taken out of the cleared region, so the white
    # rim the unmixing used to leave around them goes with them.
    filled = holes_in_the_lot(pockets, inside_the_lot(~reached)) if fill_lot else np.zeros_like(pockets)
    pockets = pockets & ~filled
    outside = reached | pockets

    alpha = np.where(outside, 0.0, 1.0).astype(np.float32)
    colour = rgb.astype(np.float32)

    # The backdrop colour behind each edge pixel, averaged over what is near it,
    # so a pixel lying against the shadow is unmixed from shadow, not from the
    # open magenta somewhere else in the frame.
    weight = outside.astype(np.float32)
    behind = np.empty_like(colour)
    near_count = np.zeros(weight.shape, dtype=np.float32)
    for channel in range(3):
        behind[:, :, channel], near_count = box_mean(colour[:, :, channel], weight, BACKDROP_RADIUS)
    fallback = colour[outside].mean(0) if outside.any() else np.array([252.0, 13.0, 249.0], dtype=np.float32)
    behind = np.where(near_count[:, :, None] > 0, behind, fallback)

    band = dilate(outside, FRINGE_RADIUS) & ~outside
    # How much of the pixel is backdrop: magenta leaves red and blue standing
    # above green by an amount that scales with its share of the pixel.
    lift = np.minimum(colour[:, :, 0], colour[:, :, 2]) - colour[:, :, 1]
    reference = np.maximum(np.minimum(behind[:, :, 0], behind[:, :, 2]) - behind[:, :, 1], 1.0)
    share = np.clip(lift / reference, 0.0, 1.0)

    covered = np.clip(1.0 - share, 0.0, 1.0)
    alpha = np.where(band, covered, alpha).astype(np.float32)

    # Undo the mix: what is left is the pixel's own colour, not a blend.
    usable = band & (alpha >= MIN_ALPHA_FOR_UNMIX)
    safe_alpha = np.where(usable, alpha, 1.0)[:, :, None]
    unmixed = (colour - (1.0 - safe_alpha) * behind) / safe_alpha
    colour = np.where(usable[:, :, None], np.clip(unmixed, 0.0, 255.0), colour)

    rgba = np.dstack([colour, alpha * 255.0]).astype(np.uint8)
    stats = {
        'backdropPercent': round(float(reached.mean()) * 100.0, 2),
        'seenThroughPercent': round(float(pockets.mean()) * 100.0, 4),
        'keptEnclosedPixels': int((enclosed & ~pockets).sum()),
        'filledLotPixels': int(filled.sum()),
        'fringePixels': int(band.sum()),
    }
    return rgba, filled, stats


# ---------------------------------------------------------------------------
# Despill
# ---------------------------------------------------------------------------

# Order 013 §3. The backdrop does not only touch the edges. It lights the whole
# model, so every surface comes back carrying a little magenta: white housewrap
# reads lavender, grey siding in shadow reads pink.
#
# Magenta is the one colour that raises red and blue together and leaves green
# alone, so the backdrop's share of a pixel is the amount by which red and blue
# BOTH stand above green. Taking that same amount off red and off blue turns a
# grey neutral and leaves every other colour its character, because the
# distance between red and blue never moves: the cream siding keeps its warmth,
# the roses keep their red, the soil keeps its rust.
#
# One thing the amount alone cannot settle is a grey wall under heavy spill
# against a flower that is honestly violet: both raise red and blue over green,
# and measured on these renders they overlap outright - housewrap in shadow
# reaches 0.22 of its own brightness, lavender petals start at 0.11.
#
# What does tell them apart is how fast the magenta itself changes from pixel
# to pixel. Light reflected off the backdrop lands on a surface evenly, so it
# drifts slowly across a wall, across a roof, and across the seam where the two
# meet. Colour that belongs to the model does not: a petal sits against a leaf,
# a rose against foliage, and the reading swings from one pixel to the next.
#
# So a pixel is corrected in full when its magenta is slight for its brightness
# OR when the magenta around it is even, and the correction fades out only
# where the picture is both strongly magenta and finely coloured.
#
# Measured over the five renders. Share of brightness: roof 0.07, shaded
# siding 0.09, housewrap 0.10 to 0.22, lavender 0.11 to 0.20. Unevenness of
# that share over a 13px window, in 255ths: shaded siding 4, roofing felt 5,
# housewrap 5, the dark seam under the eaves 5, roses 12 to 34, lavender 18
# to 41.
#
# The one case this rule would get wrong is a large, evenly purple surface.
# Nothing in this building is one.
DESPILL_FULL = 0.13
DESPILL_NONE = 0.22
EVEN_FULL = 10.0
EVEN_NONE = 20.0
EVEN_RADIUS = 6
# Right against the silhouette the renderer's own edge bleed reaches further in
# than the keyer's unmixing band, and a surface seen edge-on catches the
# backdrop at a grazing angle, so the last few pixels of a white fascia come
# back at three times the magenta of the wall behind them. Nothing on this lot
# is honestly purple within a dozen pixels of open sky, so there the magenta
# comes out whole, whatever the two readings above say.
EDGE_REACH = 12
# Stops the ratio running away in near-black pixels, where a couple of units of
# noise would otherwise read as a huge share.
DESPILL_FLOOR = 24.0


def unevenness(tint: np.ndarray, weight: np.ndarray, radius: int) -> np.ndarray:
    """How much the magenta reading moves about within a window.

    Weighted by coverage so the cleared backdrop outside the building cannot
    pass as detail and leave a pink rim along the silhouette.
    """
    mean, _ = box_mean(tint, weight, radius)
    mean_square, _ = box_mean(tint * tint, weight, radius)
    return np.sqrt(np.maximum(mean_square - mean * mean, 0.0))


def despill(
    rgba: np.ndarray,
    forced: np.ndarray | None = None,
) -> tuple[np.ndarray, dict[str, float]]:
    """RGBA with the backdrop's reflected magenta taken out of every surface.

    `forced` is corrected in full: order 014 §0 fills the holes in the lot with
    the picture's own colour, and that colour is backdrop magenta in deep
    shadow. Left to the two readings below it would be spared as honestly
    purple detail, so the hole would close as a magenta speck instead of soil.
    """
    colour = rgba[:, :, :3].astype(np.float32)
    red, green, blue = colour[:, :, 0], colour[:, :, 1], colour[:, :, 2]

    excess = np.maximum(np.minimum(red, blue) - green, 0.0)
    brightness = np.maximum(colour.max(2), DESPILL_FLOOR)
    share = excess / brightness
    by_amount = np.clip((DESPILL_NONE - share) / (DESPILL_NONE - DESPILL_FULL), 0.0, 1.0)

    coverage = rgba[:, :, 3].astype(np.float32) / 255.0
    tint = 255.0 * (np.minimum(red, blue) - green) / brightness
    even = unevenness(tint, coverage, EVEN_RADIUS)
    by_surface = np.clip((EVEN_NONE - even) / (EVEN_NONE - EVEN_FULL), 0.0, 1.0)

    edge = (coverage < 0.98)
    rim = dilate(edge, EDGE_REACH) & ~edge
    strength = np.where(rim, 1.0, np.maximum(by_amount, by_surface))
    if forced is not None:
        strength = np.where(forced, 1.0, strength)
    taken = excess * strength

    colour[:, :, 0] -= taken
    colour[:, :, 2] -= taken
    out = np.dstack([np.clip(colour, 0.0, 255.0), rgba[:, :, 3]]).astype(np.uint8)

    kept = rgba[:, :, 3] >= 250
    touched = kept & (taken >= 0.5)
    spared = kept & (excess >= 2.0) & (strength < 0.25)
    stats = {
        'despilledPercent': round(float(touched.sum()) / max(int(kept.sum()), 1) * 100.0, 2),
        'despillMean': round(float(taken[touched].mean()) if touched.any() else 0.0, 2),
        'despillMax': round(float(taken[kept].max()) if kept.any() else 0.0, 1),
        'sparedPercent': round(float(spared.sum()) / max(int(kept.sum()), 1) * 100.0, 2),
    }
    return out, stats


# ---------------------------------------------------------------------------
# Alignment
# ---------------------------------------------------------------------------

@dataclass
class Lot:
    """Where the ground sits in one stage, in source pixels."""
    left: float
    right: float
    bottom: float
    top: float

    @property
    def width(self) -> float:
        return self.right - self.left

    @property
    def centre(self) -> float:
        return (self.left + self.right) / 2.0


def measure_lot(alpha: np.ndarray) -> Lot:
    """The ground block: the widest row of the picture, and its lowest pixel.

    In this projection the lot is always wider than whatever stands on it and
    always reaches lower, so its widest row carries the two side corners and
    the last row carries the near corner. Three points fix scale and position.
    """
    solid = alpha >= 128
    rows = np.flatnonzero(solid.any(1))
    cols_per_row_left = np.argmax(solid, axis=1)
    cols_per_row_right = solid.shape[1] - 1 - np.argmax(solid[:, ::-1], axis=1)
    extent = np.where(solid.any(1), cols_per_row_right - cols_per_row_left, -1)

    widest = extent.max()
    # Rows within a pixel or two of the widest share the lot's corners; taking
    # their median keeps one stray pixel from deciding the whole alignment.
    chosen = np.flatnonzero(extent >= widest - 2)
    left = float(np.median(cols_per_row_left[chosen]))
    right = float(np.median(cols_per_row_right[chosen]))
    return Lot(left=left, right=right, bottom=float(rows[-1]), top=float(rows[0]))


def align_to(image: Image.Image, lot: Lot, reference: Lot) -> tuple[Image.Image, dict[str, float]]:
    """Scale about the lot and shift it onto the reference lot."""
    scale = reference.width / lot.width
    size = image.size
    # PIL maps output back to input, so the matrix is the inverse transform.
    inv = 1.0 / scale
    matrix = (
        inv, 0.0, lot.centre - reference.centre * inv,
        0.0, inv, lot.bottom - reference.bottom * inv,
    )
    moved = image.transform(size, Image.AFFINE, matrix, resample=Image.BICUBIC)
    shift = {
        'scale': round(scale, 5),
        'dx': round(reference.centre - lot.centre * scale, 1),
        'dy': round(reference.bottom - lot.bottom * scale, 1),
        'lotWidth': round(lot.width, 1),
        'lotCentreX': round(lot.centre, 1),
        'lotBottomY': round(lot.bottom, 1),
    }
    return moved, shift


# Pillow resamples RGBA with the alpha weighed in, both in transform() and in
# resize(): the colour under a transparent pixel is not mixed into its
# neighbours, so the cleared magenta cannot creep back. Premultiplying by hand
# first would apply the weighting twice and blow the faintest edge pixels out
# to white, which against a blue sky reads as a halo.


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

def save_within_budget(image: Image.Image, path: Path, budget: int, quality: int) -> tuple[int, int]:
    """Writes webp, stepping quality down until it fits the per-file budget."""
    for attempt in range(quality, 49, -4):
        image.save(path, 'WEBP', quality=attempt, method=6, exact=False)
        if path.stat().st_size <= budget:
            return path.stat().st_size, attempt
    return path.stat().st_size, 50


def stage_order(path: Path) -> tuple[int, str]:
    match = re.match(r'(\d+)', path.stem)
    return (int(match.group(1)) if match else 999, path.stem)


MANIFEST = Path('tools/iso-manifest.json')

NOTE = (
    'Order 013 §1. The 2048px renders are not in this repository. This file '
    'records where each one came from, its checksum, and every setting the '
    'output depends on, so the renders can be fetched again and reprocessed '
    'to the same pictures. Identical bytes need the library versions under '
    'builtWith as well, because the webp encoder is free to change.'
)


def checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for block in iter(lambda: handle.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def read_manifest(path: Path, building: str) -> tuple[dict, dict]:
    """The whole record, and this building's entry within it."""
    whole = json.loads(path.read_text()) if path.exists() else {}
    whole['note'] = NOTE
    entry = whole.setdefault('buildings', {}).setdefault(building, {})
    return whole, entry


def known_sources(entry: dict) -> dict[str, dict]:
    """What the manifest already says about each render, keyed by file name."""
    return {stage['source']: stage for stage in entry.get('stages', []) if 'source' in stage}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--manifest', default=str(MANIFEST), help='the record this run reads paths from and writes results to')
    parser.add_argument('--building', default='house', help='which building in the manifest')
    parser.add_argument('--source', help='folder of untouched renders; defaults to the manifest')
    parser.add_argument('--out', help='folder the game loads from; defaults to the manifest')
    parser.add_argument('--reference', help='stage every other stage is aligned onto')
    parser.add_argument('--width', type=int, help='output width in pixels')
    parser.add_argument('--margin', type=int, help='breathing room around the shared crop, in source pixels')
    parser.add_argument('--budget-kb', type=int, help='size ceiling per output file')
    parser.add_argument('--quality', type=int, help='starting webp quality')
    parser.add_argument('--keep-seen-through', action='store_true',
                        help='leave backdrop that shows through the frame opaque')
    parser.add_argument('--no-despill', action='store_true',
                        help='leave the backdrop\'s reflected magenta in the picture')
    parser.add_argument('--keep-lot-holes', action='store_true',
                        help='leave the sky showing through pockets inside the ground')
    args = parser.parse_args()

    manifest_path = Path(args.manifest)
    manifest, entry = read_manifest(manifest_path, args.building)
    stored = entry.get('settings', {})

    def setting(name: str, fallback):
        chosen = getattr(args, name.replace('-', '_'), None)
        if chosen is None or chosen is False:
            return stored.get(name, fallback)
        return chosen

    source = Path(args.source or entry.get('originals', '~/contractor-tycoon-art/iso/house')).expanduser()
    out = Path(args.out or entry.get('out', 'public/art/iso/house'))
    settings = {
        'reference': str(setting('reference', '5')),
        'width': int(setting('width', 1536)),
        'margin': int(setting('margin', 24)),
        'budgetKb': int(args.budget_kb if args.budget_kb is not None else stored.get('budgetKb', 600)),
        'quality': int(setting('quality', 86)),
        'seenThrough': False if args.keep_seen_through else bool(stored.get('seenThrough', True)),
        'fillLotHoles': False if args.keep_lot_holes else bool(stored.get('fillLotHoles', True)),
        'despill': False if args.no_despill else bool(stored.get('despill', True)),
        'hueWindow': [HUE_LO, HUE_HI],
        'satMin': SAT_MIN,
        'valMin': VAL_MIN,
        'pocketHueSpread': POCKET_HUE_SPREAD,
        'fringeRadius': FRINGE_RADIUS,
        'backdropRadius': BACKDROP_RADIUS,
        'minAlphaForUnmix': MIN_ALPHA_FOR_UNMIX,
        'despillFull': DESPILL_FULL,
        'despillNone': DESPILL_NONE,
        'despillFloor': DESPILL_FLOOR,
        'evenFull': EVEN_FULL,
        'evenNone': EVEN_NONE,
        'evenRadius': EVEN_RADIUS,
        'edgeReach': EDGE_REACH,
    }

    sources = sorted((p for p in source.glob('*.png')), key=stage_order)
    if not sources:
        print(f'no .png in {source}', file=sys.stderr)
        return 1

    print(f'{len(sources)} stages from {source}')

    keyed: list[tuple[Path, Image.Image, Lot, dict[str, float]]] = []
    for path in sources:
        rgb = np.asarray(Image.open(path).convert('RGB'))
        rgba, filled, stats = key_out_backdrop(
            rgb, through=settings['seenThrough'], fill_lot=settings['fillLotHoles'])
        if settings['despill']:
            rgba, spill = despill(rgba, forced=filled)
            stats.update(spill)
        image = Image.fromarray(rgba, 'RGBA')
        lot = measure_lot(rgba[:, :, 3])
        keyed.append((path, image, lot, stats))
        print(f'  keyed {path.name}: backdrop {stats["backdropPercent"]}%, '
              f'seen through the frame {stats["seenThroughPercent"]}%, '
              f'holes filled in the lot {stats["filledLotPixels"]}px, '
              f'despilled {stats.get("despilledPercent", 0)}% (mean {stats.get("despillMean", 0)}, '
              f'spared {stats.get("sparedPercent", 0)}%), '
              f'lot x {lot.left:.0f}..{lot.right:.0f} bottom {lot.bottom:.0f}')

    reference = next((e for e in keyed if e[0].stem.startswith(settings['reference'])), None)
    if reference is None:
        print(f'no stage starting with {settings["reference"]!r}', file=sys.stderr)
        return 1
    reference_lot = reference[2]
    print(f'\naligning onto {reference[0].name}: lot width {reference_lot.width:.0f}, '
          f'centre {reference_lot.centre:.0f}, bottom {reference_lot.bottom:.0f}')

    aligned: list[tuple[Path, Image.Image, dict[str, float], dict[str, float]]] = []
    for path, image, lot, stats in keyed:
        moved, shift = align_to(image, lot, reference_lot)
        aligned.append((path, moved, shift, stats))
        print(f'  {path.name}: scale x{shift["scale"]:.5f}, '
              f'dx {shift["dx"]:+.1f}px, dy {shift["dy"]:+.1f}px')

    # One rectangle for all of them: separate crops would make the building
    # jump between stages, which is exactly what the alignment pass just fixed.
    boxes = [Image.fromarray(np.asarray(img)).getbbox() for _, img, _, _ in aligned]
    margin = settings['margin']
    left = max(min(b[0] for b in boxes) - margin, 0)
    top = max(min(b[1] for b in boxes) - margin, 0)
    right = min(max(b[2] for b in boxes) + margin, aligned[0][1].width)
    bottom = min(max(b[3] for b in boxes) + margin, aligned[0][1].height)
    crop = (left, top, right, bottom)
    print(f'\nshared crop {crop} -> {right - left}x{bottom - top}')

    width = settings['width']
    height = round((bottom - top) * width / (right - left))
    out.mkdir(parents=True, exist_ok=True)

    was = known_sources(entry)
    budget = settings['budgetKb'] * 1024
    stages: list[dict] = []
    for path, image, shift, stats in aligned:
        final = image.crop(crop).resize((width, height), Image.LANCZOS)
        step = stage_order(path)[0]
        target = out / f'{step}.webp'
        size, quality = save_within_budget(final, target, budget, settings['quality'])
        print(f'  {target.name}: {size / 1024:.0f} KB at quality {quality}')
        stages.append({
            'step': step,
            'source': path.name,
            'url': was.get(path.name, {}).get('url'),
            'sha256': checksum(path),
            'sourceBytes': path.stat().st_size,
            'file': str(target),
            'bytes': size,
            'quality': quality,
            **shift,
            **stats,
        })

    entry.update({
        'originals': str(source).replace(str(Path.home()), '~'),
        'out': str(out),
        'settings': settings,
        'builtWith': {
            'pillow': PIL.__version__,
            'numpy': np.__version__,
            'webp': PIL.features.version('webp'),
        },
        'reference': reference[0].name,
        'referenceLot': asdict(reference_lot),
        'crop': {'left': left, 'top': top, 'right': right, 'bottom': bottom},
        'output': {'width': width, 'height': height},
        'stages': stages,
    })
    missing = [s['source'] for s in stages if not s['url']]
    if missing:
        print(f'\nno download address recorded for: {", ".join(missing)}', file=sys.stderr)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
    print(f'\nmanifest written to {manifest_path}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
