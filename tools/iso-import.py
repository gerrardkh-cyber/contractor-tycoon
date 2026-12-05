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
  4. measure the lot in every stage, scale and shift each one onto the
     reference stage, then crop all of them with one shared rectangle.

Run it from the repository root:

    python3 tools/iso-import.py \
        --source art-raw/iso/house --out public/art/iso/house --reference 5

The sources are never written to. Every number the alignment pass measures is
printed, and written to <out>/import-report.json.

Needs Pillow and numpy; neither is a dependency of the game itself.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import deque
from dataclasses import dataclass, asdict
from pathlib import Path

import numpy as np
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
        if centred.std() > 8.0:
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
    """Weighted mean of `values` over a square window, via summed-area tables."""

    def windowed(a: np.ndarray) -> np.ndarray:
        pad = np.pad(a, ((1, 0), (1, 0)), mode='constant')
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


def key_out_backdrop(rgb: np.ndarray, through: bool = True) -> tuple[np.ndarray, dict[str, float]]:
    """RGBA with the backdrop and its shadow gone and the edge bleed undone."""
    candidate = backdrop_mask(rgb)
    reached = reaching_the_border(candidate)
    enclosed = candidate & ~reached
    pockets = backdrop_seen_through(rgb, enclosed) if through else np.zeros_like(enclosed)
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
        'fringePixels': int(band.sum()),
    }
    return rgba, stats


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


def premultiplied(image: Image.Image) -> Image.Image:
    """Resampling blends neighbours; without this the cleared magenta creeps back."""
    a = np.asarray(image).astype(np.float32)
    a[:, :, :3] *= a[:, :, 3:4] / 255.0
    return Image.fromarray(a.astype(np.uint8), 'RGBA')


def straightened(image: Image.Image) -> Image.Image:
    a = np.asarray(image).astype(np.float32)
    alpha = a[:, :, 3:4] / 255.0
    a[:, :, :3] = np.clip(np.divide(a[:, :, :3], np.maximum(alpha, 1e-3)), 0, 255)
    return Image.fromarray(a.astype(np.uint8), 'RGBA')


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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--source', required=True, help='folder of untouched renders')
    parser.add_argument('--out', required=True, help='folder the game loads from')
    parser.add_argument('--reference', default='5', help='stage every other stage is aligned onto')
    parser.add_argument('--width', type=int, default=1536, help='output width in pixels')
    parser.add_argument('--margin', type=int, default=24, help='breathing room around the shared crop, in source pixels')
    parser.add_argument('--budget-kb', type=int, default=600, help='size ceiling per output file')
    parser.add_argument('--quality', type=int, default=86, help='starting webp quality')
    parser.add_argument('--keep-seen-through', action='store_true',
                        help='leave backdrop that shows through the frame opaque')
    args = parser.parse_args()

    source = Path(args.source)
    out = Path(args.out)
    sources = sorted((p for p in source.glob('*.png')), key=stage_order)
    if not sources:
        print(f'no .png in {source}', file=sys.stderr)
        return 1

    print(f'{len(sources)} stages from {source}')

    keyed: list[tuple[Path, Image.Image, Lot, dict[str, float]]] = []
    for path in sources:
        rgb = np.asarray(Image.open(path).convert('RGB'))
        rgba, stats = key_out_backdrop(rgb, through=not args.keep_seen_through)
        image = Image.fromarray(rgba, 'RGBA')
        lot = measure_lot(rgba[:, :, 3])
        keyed.append((path, image, lot, stats))
        print(f'  keyed {path.name}: backdrop {stats["backdropPercent"]}%, '
              f'seen through the frame {stats["seenThroughPercent"]}%, '
              f'kept enclosed {stats["keptEnclosedPixels"]} px, '
              f'lot x {lot.left:.0f}..{lot.right:.0f} bottom {lot.bottom:.0f}')

    reference = next((entry for entry in keyed if entry[0].stem.startswith(args.reference)), None)
    if reference is None:
        print(f'no stage starting with {args.reference!r}', file=sys.stderr)
        return 1
    reference_lot = reference[2]
    print(f'\naligning onto {reference[0].name}: lot width {reference_lot.width:.0f}, '
          f'centre {reference_lot.centre:.0f}, bottom {reference_lot.bottom:.0f}')

    aligned: list[tuple[Path, Image.Image, dict[str, float], dict[str, float]]] = []
    for path, image, lot, stats in keyed:
        moved, shift = align_to(premultiplied(image), lot, reference_lot)
        aligned.append((path, moved, shift, stats))
        print(f'  {path.name}: scale x{shift["scale"]:.4f}, '
              f'dx {shift["dx"]:+.1f}px, dy {shift["dy"]:+.1f}px')

    # One rectangle for all of them: separate crops would make the building
    # jump between stages, which is exactly what the alignment pass just fixed.
    boxes = [Image.fromarray(np.asarray(img)).getbbox() for _, img, _, _ in aligned]
    left = max(min(b[0] for b in boxes) - args.margin, 0)
    top = max(min(b[1] for b in boxes) - args.margin, 0)
    right = min(max(b[2] for b in boxes) + args.margin, aligned[0][1].width)
    bottom = min(max(b[3] for b in boxes) + args.margin, aligned[0][1].height)
    crop = (left, top, right, bottom)
    print(f'\nshared crop {crop} -> {right - left}x{bottom - top}')

    height = round((bottom - top) * args.width / (right - left))
    out.mkdir(parents=True, exist_ok=True)
    report: dict[str, object] = {
        'reference': reference[0].name,
        'referenceLot': asdict(reference_lot),
        'crop': {'left': left, 'top': top, 'right': right, 'bottom': bottom},
        'output': {'width': args.width, 'height': height},
        'stages': [],
    }

    budget = args.budget_kb * 1024
    for path, image, shift, stats in aligned:
        final = straightened(
            image.crop(crop).resize((args.width, height), Image.LANCZOS)
        )
        target = out / f'{stage_order(path)[0]}.webp'
        size, quality = save_within_budget(final, target, budget, args.quality)
        print(f'  {target.name}: {size / 1024:.0f} KB at quality {quality}')
        report['stages'].append({'source': path.name, 'file': target.name,
                                 'bytes': size, 'quality': quality, **shift, **stats})

    # The report belongs with the originals, not in the folder the build ships.
    (source / 'import-report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(f'\nreport written to {source / "import-report.json"}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
