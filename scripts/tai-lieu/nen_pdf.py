import sys, io, zlib, pikepdf
from pikepdf import PdfImage, Name
from PIL import Image
src, dst, maxpx = sys.argv[1], sys.argv[2], int(sys.argv[3])
pdf = pikepdf.open(src)
seen=set(); done=0; skip=[]
def objs_old():
    for page in pdf.pages:
        for name, raw in page.get_images().items():
            yield name, raw
_all=[o for o in list(pdf.objects) if isinstance(o, pikepdf.Stream) and o.get("/Subtype") == Name.Image]
_masks={o.get("/SMask").objgen for o in _all if o.get("/SMask") is not None}
for name, raw in ((str(o.objgen), o) for o in _all if o.objgen not in _masks):
    key=raw.objgen
    if key in seen: continue
    seen.add(key)
    try:
        if raw.get('/ImageMask', False): continue
        before=len(raw.read_raw_bytes())
        if before < 150_000: continue
        if raw.get('/ColorSpace') == Name.DeviceCMYK and int(raw.get('/BitsPerComponent',8)) == 8 and raw.get('/Filter') == Name.FlateDecode:
            im = Image.frombytes('CMYK', (int(raw.Width), int(raw.Height)), raw.read_bytes())
        else:
            im = PdfImage(raw).as_pil_image()
        cs_orig = raw.get('/ColorSpace')
        if im.mode not in ('RGB','L','CMYK'): im = im.convert('RGB')
        im.thumbnail((maxpx,maxpx)); w,h=im.size
        buf=io.BytesIO(); im.save(buf,'JPEG',quality=80,optimize=True)
        sm = raw.get('/SMask')
        if sm is not None:
            mim = PdfImage(sm).as_pil_image().convert('L').resize((w,h), Image.LANCZOS)
            sm.write(zlib.compress(mim.tobytes(),9), filter=Name.FlateDecode)
            sm.Width, sm.Height = w, h; sm.ColorSpace=Name.DeviceGray; sm.BitsPerComponent=8
            for k in ('/DecodeParms','/Decode','/Matte'):
                if k in sm: del sm[k]
        if buf.tell() >= before and sm is None: continue
        raw.write(buf.getvalue(), filter=Name.DCTDecode)
        raw.Width, raw.Height = w, h
        if im.mode == 'CMYK':
            raw.ColorSpace = Name.DeviceCMYK
        else:
            raw.ColorSpace = Name.DeviceRGB if im.mode=='RGB' else Name.DeviceGray
        raw.BitsPerComponent = 8
        for k in ('/DecodeParms','/Decode'):
            if k in raw: del raw[k]
        if im.mode == 'CMYK':
            raw.Decode = pikepdf.Array([1,0,1,0,1,0,1,0])
        done+=1
    except Exception as e:
        skip.append(f'{name}:{type(e).__name__}:{e}'[:120])
pdf.remove_unreferenced_resources()
pdf.save(dst, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)
print('recompressed',done,'errors',skip[:5])
