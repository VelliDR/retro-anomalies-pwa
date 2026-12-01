# ucube işi pikseller

Görsel dönüştürme, piksel sanatı ve metin efektleri oluşturmak için geliştirilmiş tarayıcı tabanlı minimalist bir araç.

## Özellikler

- **Piksel Efekti:** Görselleri piksel tabanlı grafiklere çevirme.
- **Glitch Metin & Görsel:** Metin ve resimler üzerinde bozulma/glitch efektleri oluşturma.
- **PWA Desteği:** İnternet bağlantısı olmadan da çalışabilme ve cihaza yüklenebilme.

---

## Anomalies // Retro Media Lab (v2.10) 🎨

Fotoğrafları tamamen kendi cihazınızda, sunucuya hiçbir veri göndermeden dönüştüren **çevrimdışı** görsel efekt stüdyosu. Büyük boyutlu fotoğraflarda bile donmadan, akıcı şekilde çalışır.

### Efekt Motorları 🎛️

- **Pixel Art:** Game Boy, CGA, C64, PICO-8, NES ve neon retro paletlerle fotoğrafları nostaljik piksel sanatına çevirir; isteğe bağlı LCD piksel ızgarası ekler.
- **Spider Glitch:** Renk kaymaları, çizgi roman nokta dokusu, keskin parça efektleri, yenilenebilir düzenler ve telefonda sallama/eğme hareketine tepki veren dinamik bozulmalar oluşturur.
- **Sensor Corrupt:** Bozuk kamera sensörü ve dijital kaset paraziti görünümü verir; tek tıkla farklı bozulma çeşitleri üretir.
- **Glitch Tipografi:** Görsele otomatik sığan RGB kaymalı başlık, VHS tarih/saat yazısı veya punk damga metni ekler.
- **CRT TV:** Eski tüplü televizyonların tarama çizgilerini, fosfor parlamasını, renkli ekran ızgarasını ve cam kavisini canlandırır.
- **ASCII Matrix:** Fotoğrafları harflerden, ikilik sayılardan veya kendi yazdığınız kelimelerden oluşan yeşil Matrix, kehribar, camgöbeği, daktilo kağıdı ya da renkli karakter tablolarına çevirir.
- **Market Fişi:** Taze ya da sararmış kasa fişi kağıdına nokta baskısı, yıpranma izleri, tırtıklı kenarlar ve fiş altı barkod görünümü ekler.
- **Termal Görüş (FLIR):** Isı kamerası görünümünde sıcak ve soğuk tonları farklı renk paletleriyle görselleştirir.
- **CMYK Matbaa:** Eski dergi ve gazete baskılarındaki dört renkli nokta dokusunu ve hafif baskı kaymalarını taklit eder.
- **Kötü Fotokopi (Fanzine):** Sert siyah-beyaz kontrast ve toner lekeleriyle fotokopi zine estetiği üretir.
- **Color Clash:** 80'lerin klasik ev bilgisayarlarındaki blok bazlı renk taşması hissini yaşatır.
- **Van Gogh:** Kıvrımlı fırça darbeleri, sıcak-soğuk renk titreşimi, yıldız ve ışık parlamaları ile üç boyutlu yağlı boya kabartma dokusuyla görselleri tabloya dönüştürür.
- **Minecraft:** Fotoğrafları zengin piksel bloklarından oluşan harita tablolarına, kaya ve maden katmanlı izometrik modellere ya da öğle, gün batımı ve ay ışığı atmosferiyle gölge, yansımalı su ve parlayan blok ışıkları sunan 3 boyutlu küp dünyalara dönüştürür.
- **Kartpostal / Pul:** Tırtıklı posta pulu çerçevesi, nostaljik posta mührü ve banknot gravürü tarzında el çizimi tarama efektleri uygular.

### Öne Çıkan Özellikler ✨

- **Hazır Tarifler & Örnek Görseller:** Dosya seçmeden de hemen deneyebileceğiniz hazır sahneler ve tek tıkla uygulanabilen efekt tarifleri.
- **Önce / Sonra & Hızlı Bakış:** Kaydırmalı bölünmüş ekranla ya da basılı tutarak orijinal fotoğrafla sonucu anında kıyaslama.
- **Çizgi Roman Çerçevesi ve Metin Damgası:** Tüm efektlerin üzerine konumu ayarlanabilen çizgi roman ses efekti yazısı ve kapak çerçevesi ekleme.
- **Kolay Paylaşım ve Kayıt:** PNG, WEBP veya JPEG olarak kalite ve boyut seçip indirme, tek tıkla panoya kopyalama (`Ctrl+V` ile görsel yapıştırma dahil), paylaşma ve kısa hareketli WebM video klibi kaydetme (`JPG/PNG/WEBP/HEIC` desteği).
- **Çevrimdışı ve Hızlı:** Tüm düzenlemeler tarayıcınızda kalır; uygulama cihazınıza yüklenip internetsiz ortamlarda da kullanılabilir.

### Geliştirme ve Test Komutları 💻

```bash
npm install
npm run dev        # Yerel geliştirme sunucusu
npm run lint       # Kod denetimi
npm run typecheck  # Tip denetimi
npm test           # Birim testleri
npm run build      # Üretim derlemesi ve PWA paketi
npm run test:e2e   # Tarayıcı testleri
```
