//! Decode only the first still frame. No EXIF, profiles or filenames survive re-encoding.
use anyhow::{ensure, Context, Result};
use serde_json::Value;
use windows::Win32::{Graphics::Imaging::*, System::Com::*};

pub const MAX_FILE: usize = 10 * 1024 * 1024;
pub const MAX_DECODED: usize = 64 * 1024 * 1024;
pub fn check_dimensions(w: u32, h: u32) -> Result<()> {
    ensure!(
        (1..=16384).contains(&w)
            && (1..=16384).contains(&h)
            && u64::from(w) * u64::from(h) <= (MAX_DECODED / 4) as u64,
        "图片尺寸无效或超出限制（单边 16384，RGBA 64 MiB）"
    );
    Ok(())
}

pub fn check_png_header(b: &[u8]) -> Result<()> {
    ensure!(
        b.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"),
        "无效 PNG 文件头"
    );
    let dims = b.get(16..24).context("PNG 尺寸缺失")?;
    check_dimensions(
        u32::from_be_bytes(dims[..4].try_into()?),
        u32::from_be_bytes(dims[4..].try_into()?),
    )
}

pub struct Pixels {
    pub w: u32,
    pub h: u32,
    data: Vec<u8>,
}

fn orientation(t: &[u8]) -> Option<u16> {
    let t = t.strip_prefix(b"Exif\0\0").unwrap_or(t);
    let le = match t.get(..4)? {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let word = |i: usize| -> Option<u16> {
        let b = t.get(i..i + 2)?.try_into().ok()?;
        Some(if le {
            u16::from_le_bytes(b)
        } else {
            u16::from_be_bytes(b)
        })
    };
    let b = t.get(4..8)?.try_into().ok()?;
    let i = if le {
        u32::from_le_bytes(b)
    } else {
        u32::from_be_bytes(b)
    } as usize;
    for n in 0..word(i)?.min(1024) as usize {
        let p = i + 2 + n * 12;
        if word(p)? == 274
            && word(p + 2)? == 3
            && (word(p + 4)?, word(p + 6)?) == if le { (1, 0) } else { (0, 1) }
        {
            return word(p + 8);
        }
    }
    None
}
fn metadata(b: &[u8]) -> Option<u16> {
    if b.starts_with(b"\xff\xd8") {
        let mut i = 2;
        while b.get(i) == Some(&255) {
            while b.get(i) == Some(&255) {
                i += 1
            }
            let marker = *b.get(i)?;
            if marker == 218 || marker == 217 {
                break;
            }
            i += 1;
            let size = u16::from_be_bytes(b.get(i..i + 2)?.try_into().ok()?) as usize;
            if size < 2 {
                break;
            }
            if marker == 225 {
                if let Some(o) = orientation(b.get(i + 2..i + size)?) {
                    return Some(o);
                }
            }
            i += size
        }
    } else {
        let webp = b.starts_with(b"RIFF");
        let mut i = if webp { 12 } else { 8 };
        while i + 8 <= b.len() {
            let chunk = &b[i..i + 8];
            let (len, exif) = if webp {
                (
                    u32::from_le_bytes(chunk[4..].try_into().ok()?) as usize,
                    &chunk[..4] == b"EXIF",
                )
            } else {
                (
                    u32::from_be_bytes(chunk[..4].try_into().ok()?) as usize,
                    &chunk[4..] == b"eXIf",
                )
            };
            if exif {
                return orientation(b.get(i + 8..i + 8 + len)?);
            }
            i += 8 + len + if webp { len % 2 } else { 4 }
        }
    }
    None
}
struct Com;
impl Drop for Com {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
fn with_frame<T>(
    b: &[u8],
    f: impl FnOnce(&IWICBitmapFrameDecode, u32, u32) -> Result<T>,
) -> Result<T> {
    ensure!(
        b.starts_with(b"\xff\xd8\xff")
            || b.starts_with(b"\x89PNG\r\n\x1a\n")
            || (b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP")),
        "仅支持 PNG、JPEG、WebP"
    );
    if b.starts_with(b"\x89PNG") {
        check_png_header(b)?;
    }
    unsafe {
        let _guard = CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .ok()
            .map(|_| Com);
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let stream = factory.CreateStream()?;
        stream.InitializeFromMemory(b)?;
        let decoder = factory
            .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
            .context("WIC 无法识别图片，请检查格式与系统解码器")?;
        let frame = decoder.GetFrame(0)?;
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h)?;
        check_dimensions(w, h)?;
        f(&frame, w, h)
    }
}
pub fn size(b: &[u8]) -> Option<(u32, u32)> {
    with_frame(b, |_, w, h| {
        Ok(if matches!(metadata(b), Some(5..=8)) {
            (h, w)
        } else {
            (w, h)
        })
    })
    .ok()
}
impl Pixels {
    pub fn decode(b: &[u8]) -> Result<Self> {
        with_frame(b, |frame, w, h| {
            let mut data = vec![0; w as usize * h as usize * 4];
            unsafe {
                WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, frame)?.CopyPixels(
                    std::ptr::null(),
                    w * 4,
                    &mut data,
                )?;
            }
            let o = metadata(b).unwrap_or(1);
            if !(2..=8).contains(&o) {
                return Ok(Self { w, h, data });
            }
            let (dw, dh) = if o >= 5 { (h, w) } else { (w, h) };
            let mut dst = vec![0; data.len()];
            for y in 0..h {
                for x in 0..w {
                    let a = w - 1 - x;
                    let c = h - 1 - y;
                    let (dx, dy) = match o {
                        2 => (a, y),
                        3 => (a, c),
                        4 => (x, c),
                        5 => (y, x),
                        6 => (c, x),
                        7 => (c, a),
                        _ => (y, a),
                    };
                    let from = ((y * w + x) * 4) as usize;
                    let to = ((dy * dw + dx) * 4) as usize;
                    dst[to..to + 4].copy_from_slice(&data[from..from + 4])
                }
            }
            Ok(Self {
                w: dw,
                h: dh,
                data: dst,
            })
        })
    }
    pub fn render(&self, region: &Value, edge: u32) -> Result<Self> {
        let field = |k: &str| {
            region[k]
                .as_u64()
                .and_then(|v| u32::try_from(v).ok())
                .context("region 需包含 x, y, width, height 像素整数")
        };
        let (x, y, w, h) = if region.is_null() {
            (0, 0, self.w, self.h)
        } else {
            (field("x")?, field("y")?, field("width")?, field("height")?)
        };
        ensure!(
            w > 0 && h > 0 && x < self.w && y < self.h && w <= self.w - x && h <= self.h - y,
            "裁切超出图片边界"
        );
        let longest = w.max(h);
        let scale = |v: u32| (v * edge.min(longest) / longest).max(1);
        let (dw, dh) = (scale(w), scale(h));
        let mut data = Vec::with_capacity((dw * dh * 4) as usize);
        for j in 0..dh {
            for i in 0..dw {
                let mut sum = [0u32; 4];
                let mut n = 0;
                for sy in y + j * h / dh..y + (j + 1) * h / dh {
                    for sx in x + i * w / dw..x + (i + 1) * w / dw {
                        let p = ((sy * self.w + sx) * 4) as usize;
                        for k in 0..4 {
                            sum[k] += self.data[p + k] as u32
                        }
                        n += 1
                    }
                }
                data.extend(sum.map(|v| (v / n) as u8))
            }
        }
        Ok(Self { w: dw, h: dh, data })
    }
    pub fn png(&self) -> Result<Vec<u8>> {
        let mut buf = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut buf, self.w, self.h);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_compression(png::Compression::Fast);
            encoder.write_header()?.write_image_data(&self.data)?;
        }
        Ok(buf)
    }
}
