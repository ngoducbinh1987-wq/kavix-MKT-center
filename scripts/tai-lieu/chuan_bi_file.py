import os, sys, json, hashlib, re, shutil, unicodedata
from PIL import Image
SRC = sys.argv[1]; OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)
def slug(s):
    s = s.replace('Đ','D').replace('đ','d')
    s = unicodedata.normalize('NFKD', s).encode('ascii','ignore').decode()
    s = re.sub(r'[^A-Za-z0-9]+','-',s).strip('-').lower()
    return s
M='1.Marketing'; K=M+'/KAVIX'; A=K+'/Ads Media'; N=K+'/ảnh nguyên liệu'
# (source, storage_path, asset_type, title, tags, approved, kind)
items = [
 ('2. Catalog SP/KAVIX_Catalog_San_Pham_2026_v3.pdf','tai-lieu-in/catalog-san-pham-kavix-2026-v3.pdf','catalog','Catalog sản phẩm KAVIX 2026 v3',['catalog','final'],True,'catalogue'),
 (K+'/Brochure KAVIX Final.pdf','tai-lieu-in/brochure-kavix-final.pdf','brochure','Brochure KAVIX (bản Final)',['brochure','final'],True,'catalogue'),
 (K+'/Tờ gấp 3 Kavix Final.pdf','tai-lieu-in/to-gap-3-kavix-final.pdf','brochure','Tờ gấp 3 KAVIX (bản Final)',['to-gap','final'],True,'catalogue'),
 (K+'/Kẹp file Kavix Final.pdf','tai-lieu-in/kep-file-kavix-final.pdf','stationery','Kẹp file KAVIX (bản Final)',['nhan-dien','final'],True,None),
 (K+'/Tiêu đề thư Kavix.pdf','tai-lieu-in/tieu-de-thu-kavix.pdf','stationery','Tiêu đề thư KAVIX',['nhan-dien'],True,None),
 (M+'/26.3390 - PKQ_0001_Quatest1_KV15.pdf','chung-nhan/kv15-iec60331-21-quatest1-pkq-26-3390.pdf','certificate','Kết quả thử nghiệm IEC 60331-21 – Quatest 1 – PKQ 26.3390 (KV15)',['chung-nhan','iec60331-21','quatest1','kv15'],True,'datasheet'),
 (M+'/Kavix_ma SP.xlsx','du-lieu-sp/kavix-ma-sp.xlsx','data','Bảng mã sản phẩm KAVIX',['ma-sp'],True,'datasheet'),
 (M+'/Kavix_ma_SP_noi_dung_in_27112026.xlsx','du-lieu-sp/kavix-ma-sp-noi-dung-in-27112026.xlsx','data','Mã SP và nội dung in trên vỏ cáp (27/11/2026)',['ma-sp','noi-dung-in'],True,'datasheet'),
 (K+'/KAVIX_Cap_Tin_Hieu_Chong_Chay_Chong_Nhieu_Catalog.xlsx','du-lieu-sp/catalog-cap-tin-hieu-chong-chay-chong-nhieu.xlsx','data','Catalog cáp tín hiệu chống cháy chống nhiễu',['catalog','cap-tin-hieu'],True,'datasheet'),
 (K+'/KAVIX_Catalog_Cap_Dieu_Khien_AWG_Hoan_thien.xlsx','du-lieu-sp/catalog-cap-dieu-khien-awg.xlsx','data','Catalog cáp điều khiển AWG (hoàn thiện)',['catalog','cap-dieu-khien'],True,'datasheet'),
 (K+'/KAVIX_Day_Dien_Dan_Dung_Chong_Chay_Catalog_MASTER.xlsx','du-lieu-sp/catalog-day-dien-dan-dung-chong-chay-master.xlsx','data','Catalog dây điện dân dụng chống cháy (MASTER)',['catalog','day-dien-dan-dung'],True,'datasheet'),
 (K+'/KAVIX.png','logo/kavix-logo.png','logo','Logo KAVIX',['logo'],True,None),
 (K+'/KAVIX-2.png','logo/kavix-logo-2.png','logo','Logo KAVIX (phiên bản 2)',['logo'],True,None),
]
ai = {'6dd5a43f-c0bd-4e79-aee0-bfaef16ffc43.png','f22bf926-34c7-49fe-90c4-08da0ce099a0.png'}
def add_img(rel, folder, title, tags, approved=False):
    base = os.path.splitext(os.path.basename(rel))[0]
    if base.endswith('.jpg'): base=base[:-4]
    items.append((rel, f'anh/{folder}/{slug(base)}.webp','image',title,tags,approved,None))
for f in sorted(os.listdir(os.path.join(SRC,A))):
    add_img(A+'/'+f,'quang-cao','Ảnh quảng cáo – '+os.path.splitext(f)[0],['quang-cao','ads-media'],True)
for f in sorted(os.listdir(os.path.join(SRC,N))):
    if f.endswith(('.mp4','.pdf')): continue
    low=f.lower()
    if f in ai: add_img(N+'/'+f,'minh-hoa-ai','Ảnh minh họa (AI tạo) – không dùng như ảnh thật',['anh-ai','minh-hoa','khong-phai-anh-that'])
    elif low.startswith('he-thong'): add_img(N+'/'+f,'ung-dung','Ảnh ứng dụng – '+os.path.splitext(f)[0],['ung-dung'])
    elif 'cấu trúc' in low or 'cắt lớp' in low: add_img(N+'/'+f,'cau-truc','Ảnh cấu trúc cáp – '+os.path.splitext(f)[0],['cau-truc-cap'])
    elif low.startswith('content ads'): add_img(N+'/'+f,'quang-cao','Ảnh quảng cáo – '+os.path.splitext(f)[0],['quang-cao'])
    elif low.startswith('quatest'): add_img(N+'/'+f,'chung-nhan','Ảnh logo/chứng nhận Quatest 1',['chung-nhan','quatest1'])
    else: add_img(N+'/'+f,'san-pham','Ảnh sản phẩm – '+os.path.splitext(f)[0],['san-pham'])
i=1
for f in sorted(os.listdir(os.path.join(SRC,K))):
    if f.startswith('1792655'):
        items.append((K+'/'+f,f'anh/nha-xuong/nha-xuong-bmt-{i:02d}.webp','image',f'Ảnh nhà xưởng BMT {i:02d} (giai đoạn lắp đặt)',['nha-xuong','nha-may-bmt'],False,None)); i+=1
items.append((K+'/1792743867235_2381332577916821207_g6669375510483394901_84479df00cdf1af0046465adc03205f7.jpg','anh/san-pham/cap-chong-chay-homesafe-cam.webp','image','Ảnh sản phẩm – cáp chống cháy KAVIX HomeSafe màu cam',['san-pham','homesafe'],False,None))
items.append((K+'/808786545_122109672747449432_2308689156327261026_n.jpg','anh/banner/kavix-logo-nen-ky-thuat.webp','image','Ảnh đại diện KAVIX (logo trên nền)',['banner','facebook'],True,None))
items.append((K+'/809585699_122109678957449432_5869948337664881825_n.jpg','anh/banner/kavix-banner-cap-chong-chay.webp','image','Banner KAVIX – Cáp chống cháy',['banner','facebook'],True,None))
seen=set(); man=[]
for src,dst,typ,title,tags,appr,kd in items:
    assert dst not in seen, dst; seen.add(dst)
    sp=os.path.join(SRC,src); dp=os.path.join(OUT,dst); os.makedirs(os.path.dirname(dp),exist_ok=True)
    if dst.endswith('.webp') and not src.endswith('.webp'):
        im=Image.open(sp); im.load()
        if im.mode in ('P','LA'): im=im.convert('RGBA')
        elif im.mode not in ('RGB','RGBA'): im=im.convert('RGB')
        im.thumbnail((1600,1600)); im.save(dp,'WEBP',quality=82,method=6)
        w,h=im.size
    else:
        shutil.copyfile(sp,dp); w=h=None
    b=open(dp,'rb').read()
    man.append(dict(src=src,path=dst,asset_type=typ,title=title,tags=tags,approved=appr,doc_type=kd,
        bytes=len(b),src_bytes=os.path.getsize(sp),sha256=hashlib.sha256(b).hexdigest(),w=w,h=h))
json.dump(man,open(os.path.join(OUT,'_manifest.json'),'w'),ensure_ascii=False,indent=1)
print(len(man),'files', sum(m['src_bytes'] for m in man)/1e6,'MB ->',sum(m['bytes'] for m in man)/1e6,'MB')
