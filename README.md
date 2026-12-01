# ucube işi pikseller

Görsel dönüştürme, piksel sanatı ve metin efektleri oluşturmak için geliştirilmiş tarayıcı tabanlı minimalist bir araç.

## Özellikler

- **Piksel Efekti:** Görselleri piksel tabanlı grafiklere çevirme.
- **Glitch Metin & Görsel:** Metin ve resimler üzerinde bozulma/glitch efektleri oluşturma.
- **PWA Desteği:** İnternet bağlantısı olmadan da çalışabilme ve cihaza yükleneb

---

## Anomalies // Retro Media Lab (v2.10) 🎨

Fotoğrafları tamamen tarayıcı üzerinde, sunucuya hiçbir veri göndermeden işleyen **çevrimdışı PWA** görsel efekt laboratuvarı. WebGL2 shader hızlandırma ve Web Worker arka plan işleme desteğiyle yüksek çözünürlüklü görsellerde akıcı çalışır.

### Efekt Motorları 🎛️

- **Pixel Art:** Game Boy, GB Pocket, CGA, C64, PICO-8, NES, 1-Bit Monokrom, Cyberpunk ve Vaporwave paletleriyle Bayer, Floyd-Steinberg veya Atkinson dithering ve opsiyonel LCD piksel ızgarası.
- **Spider Glitch:** Kromatik kayma, Ben-Day nokta deseni, keskin poligon parçaları, varyasyon yenileme ve mobilde sarsıntı/eğim (jiroskop) tepkisi *(WebGL2 + CPU)*.
- **Sensor Corrupt:** Chaos blok bozulmaları ve Standard RGB satır/bit kayması *(Web Worker)*.
- **Glitch Tipografi:** Görsele otomatik sığan RGB Shift, VHS Timestamp ve Punk Stamp metin efektleri.
- **CRT TV:** Ayarlanabilir tarama çizgileri, fosfor bloom parlaması, RGB aperture grille ızgarası ve tüp eğriliği *(WebGL2 + CPU)*.
- **ASCII Matrix:** Karakter seti (Yoğunluk, Binary, Hex, Özel Metin) ve Matrix/Amber/Cyan/Daktilo/Renkli ASCII modları *(WebGL2 + CPU)*.
- **Market Fişi:** Termal kağıt dokusu, Atkinson/Bayer tarama, yazıcı aşınması, tırtıklı kenarlar ve opsiyonel POS barkod alt bilgisi *(Web Worker)*.
- **Termal Görüş (FLIR):** Ironbow, Rainbow ve Emerald renk haritaları *(WebGL2 + CPU)*.
- **CMYK Matbaa:** Ofset baskı halftone rozet açıları ve ayarlanabilir kanal kayması *(WebGL2 + CPU)*.
- **Kötü Fotokopi (Fanzine):** Yüksek kontrastlı fanzin eşikleme ve toner kirliliği *(WebGL2 + CPU)*.
- **Color Clash:** ZX Spectrum 8×8 renk niteliği çakışması benzetimi *(Web Worker)*.
- **Van Gogh:** Scharr yapı tensörü, OKLab pigment titreşimi, kıvrımlı fırça şeritleri ve Blinn-Phong impasto kabartma ışığı *(WebGL2 + Web Worker)*.
- **Minecraft:** OKLab renk eşlemeli 2D dokulu harita ve 2.5D izometrik voksel yığınları (Klasik / Renkli palet).
- **Kartpostal / Pul:** Tırtıklı pul çerçevesi, opsiyonel posta damgası mührü ve Scharr tensörü tabanlı banknot gravür tarama *(Web Worker)*.

### Öne Çıkan Özellikler ✨

- **Hazır Tarifler & Çevrimdışı Örnekler:** Tek tıkla uygulanabilen kürasyonlu tarifler ve dosya yüklemeden denenebilen dahili örnek görseller.
- **Önce / Sonra & Hızlı Önizleme:** Etkileşimli sürgülü bölünmüş ekran, basılı tutarak orijinale bakma ve anlık GPU/Worker/CPU telemetrisi.
- **Global Metin Damgası:** Tüm motorların üzerine çizgi roman kapak çerçevesi ve konumlandırılabilir onomatopoeia metin damgası ekleme.
- **Esnek Dışa Aktarma & Pano:** PNG/WEBP/JPEG dışa aktarma, çıktı boyut önizlemesi, tek tıkla panoya kopyalama (`Ctrl+V` yapıştırma dahil), Web Share ve hareketli WebM döngü kaydı.
- **Duyarlı Stüdyo Arayüzü:** Geniş ekranlarda iki sütunlu stüdyo düzeni ve tek tıkla WebGL2 / CPU geçişi.

### Geliştirme ve Test Komutları 💻

```bash
npm install
npm run dev        # Yerel geliştirme sunucusu
npm run lint       # ESLint kod denetimi
npm run typecheck  # TypeScript tip denetimi
npm test           # Vitest birim testleri
npm run build      # Üretim derlemesi ve PWA manifest üretimi
npm run test:e2e   # Playwright tarayıcı testleri
```
