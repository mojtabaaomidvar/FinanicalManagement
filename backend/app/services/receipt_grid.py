"""Find item bands in photographed receipts with ruled, multiline tables."""
from dataclasses import dataclass
from statistics import median


@dataclass(frozen=True)
class Rule:
    start: int
    end: int
    slope: float
    offset: float
    strength: float

    def at(self, x):
        return self.slope * x + self.offset


def rules(mask, segments, vertical=False):
    import numpy as np
    h, w = mask.shape
    for x, y, u, v in segments.tolist():
        if vertical:
            x, y, u, v = y, x, v, u
        if u < x:
            x, y, u, v = u, v, x, y
        length = u - x
        if length < w * (.14 if vertical else .18) or abs(v - y) > length * (.30 if vertical else .32):
            continue
        slope = (v - y) / length
        offset = y - slope * x
        xx = np.arange(x, u)
        yy = np.rint(xx * slope + offset).astype(int)
        support = np.logical_or.reduce([mask[np.clip(yy + d, 0, h - 1), xx] != 0 for d in (-1, 0, 1)])
        strength = float(support.mean())
        if strength >= (.82 if vertical else .79):
            yield Rule(x, u, slope, offset, strength)


def group(lines, at, distance):
    groups = []
    for line in sorted(lines, key=lambda r: r.at(at)):
        if groups and line.at(at) - groups[-1][0].at(at) < distance:
            groups[-1].append(line)
        else:
            groups.append([line])
    return [max(g, key=lambda r: (r.end - r.start) * r.strength) for g in groups]


def intersection(horizontal, vertical):
    x = (vertical.offset + vertical.slope * horizontal.offset) / (1 - vertical.slope * horizontal.slope)
    return x, horizontal.at(x)


def bands(image):
    import cv2 as cv
    import numpy as np
    from PIL import Image

    gray = np.asarray(image.convert('L'))
    h, w = gray.shape
    block = max(21, (w // 32) | 1)
    mask = cv.adaptiveThreshold(gray, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, block, 12)
    segments = cv.HoughLinesP(mask, 1, np.pi / 360, max(35, w // 15),
                              minLineLength=max(35, w // 7), maxLineGap=max(5, w // 36))
    if segments is None or len(segments) > 2400:
        return []
    segments = segments.reshape(-1, 4)
    horizontal = list(rules(mask, segments))
    vertical = list(rules(mask.T, segments, vertical=True))

    best = None
    for mid in (h * .40, h * .55, h * .70):
        columns = group([r for r in vertical if r.start - h*.06 < mid < r.end + h*.06], mid, w*.014)
        for a, b, c in zip(columns, columns[1:], columns[2:]):
            ax, bx, cx = (r.at(mid) for r in (a, b, c))
            if not (.042*w <= bx-ax <= .20*w and .032*w <= cx-bx <= .14*w and cx < .81*w):
                continue
            overlap_start = max(r.start for r in (a, b, c))
            overlap_end = min(r.end for r in (a, b, c))
            if overlap_end - overlap_start < h*.09:
                continue
            wide = group([r for r in horizontal if r.start < cx+.025*w and r.end > cx+.15*w], cx, max(5,h*.008))
            core = [r for r in wide if overlap_start-h*.09 < r.at(cx) < overlap_end+h*.10]
            if len(core) < 4:
                continue
            score = (len(core), overlap_end-overlap_start, sum(r.end-r.start for r in core))
            if best is None or score > best[0]:
                best = score, (a, b, c), wide, core, cx
    if best is None:
        return []
    _, (a, b, c), wide, core, cx = best
    right = min(w-1, round(median(r.end for r in core) + w*.06))
    right_rule = Rule(0, h, 0, right, 1)
    # Estimate the first column's outer edge from the widths of the price columns.
    left_rule = Rule(0, h, 2.5*a.slope-1.5*b.slope, 2.5*a.offset-1.5*b.offset, 1)
    start_at = core[0].at(cx) - .06*h
    wide = [r for r in wide if r.at(cx) > start_at]
    if len(wide) > 116:
        return []

    def crop(top, bottom, left, right):
        pts = np.float32([intersection(top,left), intersection(top,right),
                          intersection(bottom,right), intersection(bottom,left)])
        width = round(max(np.linalg.norm(pts[1]-pts[0]), np.linalg.norm(pts[2]-pts[3])))
        height = round(max(np.linalg.norm(pts[3]-pts[0]), np.linalg.norm(pts[2]-pts[1])))
        if width < 14 or height < 12 or height > h*.12:
            return None
        dst = np.float32([[0,0],[width,0],[width,height],[0,height]])
        cell = cv.warpPerspective(gray, cv.getPerspectiveTransform(pts,dst), (width,height), borderValue=255)
        return Image.fromarray(cell[4:-4, 4:-4])

    result = []
    for top, bottom in zip(wide, wide[1:]):
        if bottom.at(cx)-top.at(cx) < max(14,h*.012):
            continue
        item = [crop(top,bottom,l,r) for l,r in zip((left_rule,a,b,c),(a,b,c,right_rule))]
        summary = crop(top,bottom,left_rule,c)
        if summary is not None and all(im is not None for im in item):
            result.append((*item,summary))
    return result


def text_lines(image, *, description=False):
    """Return aligned gray and thresholded views of the same printed line."""
    import cv2 as cv
    import numpy as np
    from PIL import Image, ImageOps

    gray = np.asarray(image)
    mask = cv.adaptiveThreshold(gray, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 21, 11)
    n, labels, stats, _ = cv.connectedComponentsWithStats(mask)
    keep = np.zeros(n, np.uint8)
    for i, (x, _, w, h, area) in enumerate(stats[1:].tolist(), 1):
        if area >= 3 and h < image.height*.60 and w < image.width*.85 and not (
            h >= 11 and w <= 3 and (x < 5 or x+w > image.width-5)
        ):
            keep[i] = 255
    mask = keep[labels]
    if description:
        # A narrow row index at the far right often bridges two lines of text.
        bright = cv.divide(gray, cv.GaussianBlur(gray, (0, 0), 7), scale=215)
        pos = np.flatnonzero((bright < 135).sum(axis=1) >= max(4, image.width // 42))
    else:
        counts = np.sum(mask != 0, axis=1)
        pos = np.flatnonzero(counts >= (1 if image.width < 70 else 3))
    for group in np.split(pos, np.flatnonzero(np.diff(pos)>2)+1):
        if len(group) < 4:
            continue
        y, z = int(group[0]), int(group[-1])+1
        xs = np.flatnonzero(mask[y:z].sum(axis=0))
        if len(xs) < 2:
            continue
        if description:
            parts = np.split(xs, np.flatnonzero(np.diff(xs) > max(12, image.width//10)) + 1)
            if len(parts) > 1 and parts[-1][0] > image.width*.8 and len(parts[-1]) < image.width*.10:
                xs = np.concatenate(parts[:-1])
        x, w = int(xs[0]), int(xs[-1])+1
        raw = image.crop((max(0,x-2),max(0,y-2),min(w+2,image.width),min(z+2,image.height)))
        clean = Image.fromarray(255-mask[y:z,x:w])
        yield tuple(ImageOps.expand(ImageOps.autocontrast(view).resize((view.width*2,view.height*2),
                                Image.Resampling.LANCZOS), border=6, fill=255) for view in (raw, clean))


def numeric_views(image, *, quantity):
    """Preserve weak digits and separators while removing table edges and shadows."""
    import cv2 as cv
    import numpy as np
    from PIL import Image, ImageOps

    margin = max(1, int(image.height * .14))
    gray = np.asarray(image)[margin:-margin, 2:-2]
    if min(gray.shape) < 5:
        return [], False
    flat = cv.divide(gray, cv.GaussianBlur(gray, (0, 0), 7), scale=215)
    ys = np.flatnonzero((flat < 165).sum(axis=1) >= (1 if quantity else 3))
    runs = [r for r in np.split(ys, np.flatnonzero(np.diff(ys) > 3)+1) if len(r) >= 4]
    if len(runs) != 1:
        return [], False
    top, end = int(runs[0][0]), int(runs[0][-1])+1
    y, z = max(0, top-2), end+2
    ink = (flat[y:z] < 175).astype('uint8')
    # A very narrow vertical stem can look like a six on thermal paper.
    # This only supplies an alternative for cross-checking against printed totals.
    components = cv.connectedComponentsWithStats(ink)[2][1:].tolist()
    tall = sorted(c for c in components if c[3] >= (end-top)*.65)
    stem = False
    if tall:
        left, start, width, height, _ = tall[0]
        lower = ink[start+height//2:start+height, left:left+width]
        stem = (height >= 6 and width <= height*.48 and lower.any(axis=0).sum() <= height*.3
                and (not quantity or len(tall) == 1))
    x, w = (flat.shape[1]//5, 4*flat.shape[1]//5) if quantity else (0, flat.shape[1])
    if quantity and any(c[0] < x or c[0] + c[2] > w for c in tall):
        return [], False
    views = []
    for pixels in (gray, flat):
        view = ImageOps.autocontrast(Image.fromarray(pixels[y:z, x:w]))
        views.append(view.resize((view.width*2, view.height*2), Image.Resampling.LANCZOS))
    return [tuple(views)], stem


def summary_lines(image):
    """Read one amount in a merged summary cell, excluding border fragments."""
    import cv2 as cv
    import numpy as np
    from PIL import Image, ImageOps

    gray = np.asarray(image)
    flat = cv.divide(gray, cv.GaussianBlur(gray, (0, 0), 7), scale=215)
    pos = np.flatnonzero((flat < 140).sum(axis=0) >= 2)
    groups = [g for g in np.split(pos, np.flatnonzero(np.diff(pos) > 12)+1)
              if len(g) and g[-1]-g[0] > max(8, image.width*.08)]
    if len(groups) != 1:
        return
    start, end = max(0, int(groups[0][0])-4), int(groups[0][-1])+5
    views = []
    for pixels in (gray, flat):
        line = ImageOps.autocontrast(Image.fromarray(pixels[:, start:end]))
        views.append(line.resize((line.width*2, line.height*2), Image.Resampling.LANCZOS))
    yield tuple(views)
