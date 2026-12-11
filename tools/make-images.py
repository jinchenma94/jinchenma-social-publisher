"""生成插件图标和样例封面（图标缩放需安装 Pillow）。用法：python3 tools/make-images.py"""
import struct, zlib, os
from PIL import Image

def png(path, w, h, pixel):
    rows = b''.join(b'\x00' + b''.join(bytes(pixel(x, y, w, h)) for x in range(w)) for y in range(h))
    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) \
        + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(data)

master = Image.open('tools/logo-master.png').convert('RGBA')
# 按可见图案取方形画布，让细线在工具栏的小尺寸里也能辨认。
alpha = master.getchannel('A')
left, top, right, bottom = alpha.point(lambda a: 255 if a >= 16 else 0).getbbox()
side = max(right - left, bottom - top)
cx, cy = (left + right) // 2, (top + bottom) // 2
master = master.crop((cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side))
for size in (16, 32, 48, 128):
    extent = 96 if size == 128 else size
    icon = Image.new('RGBA', (size, size))
    offset = (size - extent) // 2
    icon.paste(master.resize((extent, extent), Image.Resampling.LANCZOS), (offset, offset))
    icon.save(f'icons/icon{size}.png')

def cover(color):
    def f(x, y, w, h):
        t = y / h
        return (int(color[0] * (1 - t) + 20 * t), int(color[1] * (1 - t) + 20 * t), int(color[2] * (1 - t) + 40 * t), 255)
    return f

png('examples/demo-episode/封面/竖.png', 300, 400, cover((37, 99, 235)))
png('examples/demo-episode/封面/横.png', 400, 300, cover((219, 39, 119)))
print('done')
