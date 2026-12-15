# sprites/*.png의 빈 여백을 잘라 study-cafe-3d/*.webp로 저장하고, 잘린 위치를 study-cafe-3d-parts.js에 적는다.
import glob, json, os, re
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.join(here, "..", "..")
# 일부 그림만 다시 그려도 나머지 위치는 그대로 둔다.
with open(os.path.join(root, "study-cafe-3d-parts.js"), encoding="utf-8") as old: parts = json.loads(re.search(r"= (\{.*\});", old.read()).group(1))
for f in sorted(glob.glob(os.path.join(here, "sprites", "*.png"))):
    name = os.path.splitext(os.path.basename(f))[0]; im = Image.open(f).convert("RGBA")
    box = (0, 0) + im.size if name == "floor" else im.getchannel("A").point(lambda a: 255 if a > 3 else 0).getbbox()
    parts[name] = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
    im.crop(box).save(os.path.join(root, "study-cafe-3d", name + ".webp"), quality=88, method=6)
with open(os.path.join(root, "study-cafe-3d-parts.js"), "w", encoding="utf-8", newline="\n") as out:
    out.write("// scripts/study-cafe-3d/pack.py가 만든다. 그림별 [왼쪽, 위, 가로, 세로] (원본 128px = 1칸).\nwindow.STUDY_CAFE_3D_PARTS = " + json.dumps(dict(sorted(parts.items())), separators=(",", ":")) + ";\n")
