"""生成 KN 的应用图标源图（1024×1024 PNG），再用 `pnpm tauri icon` 转成各尺寸。

设计：圆角方块 + 湖蓝竖向渐变 + 白色 KN，尽量简单，任务栏 16px 下也认得出。
"""

from PIL import Image, ImageDraw, ImageFont

SIZE = 1024
RADIUS = 224
MARGIN = 40
TOP = (43, 137, 216)
BOTTOM = (10, 88, 158)
FONT = r"C:\Windows\Fonts\seguisb.ttf"


def main() -> None:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

    # 竖向渐变：先画满一列，再拉伸到整块，抗锯齿交给遮罩。
    grad = Image.new("RGBA", (1, SIZE))
    for y in range(SIZE):
        t = y / (SIZE - 1)
        grad.putpixel(
            (0, y),
            tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,),
        )
    grad = grad.resize((SIZE, SIZE))

    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (MARGIN, MARGIN, SIZE - MARGIN, SIZE - MARGIN), radius=RADIUS, fill=255
    )
    img.paste(grad, (0, 0), mask)

    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(FONT, 372)
    # `KN` 的字面右边留白多，整体往左挪一点才是视觉居中。
    box = draw.textbbox((0, 0), "KN", font=font)
    x = (SIZE - (box[2] - box[0])) / 2 - box[0] - 8
    y = (SIZE - (box[3] - box[1])) / 2 - box[1] - 6
    draw.text((x, y), "KN", font=font, fill=(255, 255, 255, 255))

    img.save("src-tauri/icon-source.png")
    print("src-tauri/icon-source.png")


if __name__ == "__main__":
    main()
