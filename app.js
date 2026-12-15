(() => {
  'use strict';

  const pasteBtn = document.getElementById('pasteBtn');
  const clearBtn = document.getElementById('clearBtn');
  const dropZone = document.getElementById('dropZone');
  const placeholder = document.getElementById('placeholder');
  const preview = document.getElementById('preview');

  const statusIcon = document.getElementById('statusIcon');
  const iconIdle = document.getElementById('iconIdle');
  const iconLoading = document.getElementById('iconLoading');
  const iconSuccess = document.getElementById('iconSuccess');
  const iconError = document.getElementById('iconError');
  const statusTitle = document.getElementById('statusTitle');
  const statusDetail = document.getElementById('statusDetail');
  const progressWrap = document.getElementById('progressWrap');
  const progressBar = document.getElementById('progressBar');
  const progressLabel = document.getElementById('progressLabel');

  const resultCard = document.getElementById('resultCard');
  const steamIdValue = document.getElementById('steamIdValue');
  const profileLink = document.getElementById('profileLink');
  const profileUrlText = document.getElementById('profileUrlText');
  const copyBtn = document.getElementById('copyBtn');
  const copyBtnText = document.getElementById('copyBtnText');
  const copyIcon = document.getElementById('copyIcon');
  const copiedIcon = document.getElementById('copiedIcon');

  let currentObjectUrl = null;
  let currentImageSource = null;
  let ocrJobId = 0;
  let copyFeedbackTimer = null;

  function setStatus(state, title, detail) {
    statusIcon.className = 'status-icon status-' + state;
    iconIdle.classList.toggle('hidden', state !== 'idle');
    iconLoading.classList.toggle('hidden', state !== 'loading');
    iconSuccess.classList.toggle('hidden', state !== 'success');
    iconError.classList.toggle('hidden', state !== 'error');
    statusTitle.textContent = title;
    statusDetail.textContent = detail;
  }

  function showProgress(show) {
    progressWrap.classList.toggle('hidden', !show);
    progressWrap.setAttribute('aria-hidden', show ? 'false' : 'true');
    if (!show) {
      progressBar.style.width = '0%';
      progressLabel.textContent = '0%';
    }
  }

  function updateProgress(value) {
    const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
    progressBar.style.width = pct + '%';
    progressLabel.textContent = pct + '%';
  }

  function hideResult() {
    resultCard.classList.add('hidden');
    steamIdValue.textContent = '';
    profileLink.href = '#';
    profileUrlText.textContent = '';
  }

  function showResult(steamId) {
    const url = 'https://steamcommunity.com/profiles/' + steamId;
    steamIdValue.textContent = steamId;
    profileLink.href = url;
    profileUrlText.textContent = url;
    resultCard.classList.remove('hidden');
  }

  function resetCopyButton() {
    if (copyFeedbackTimer) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    copyBtnText.textContent = 'Копировать';
    copyIcon.classList.remove('hidden');
    copiedIcon.classList.add('hidden');
  }

  function showCopyFeedback() {
    copyBtnText.textContent = 'Скопировано';
    copyIcon.classList.add('hidden');
    copiedIcon.classList.remove('hidden');
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(resetCopyButton, 1600);
  }

  function revokeCurrentImage() {
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
    currentImageSource = null;
  }

  function clearImage() {
    ocrJobId += 1; // invalidate any in-flight OCR callbacks
    revokeCurrentImage();
    preview.removeAttribute('src');
    preview.classList.add('hidden');
    placeholder.classList.remove('hidden');
    dropZone.classList.remove('has-image');
    clearBtn.classList.add('hidden');
    hideResult();
    showProgress(false);
    setStatus('idle', 'Ожидание скриншота', 'После вставки начнётся автоматическое распознавание.');
  }

  function setImageFromBlob(blob) {
    if (!blob || !blob.type || !blob.type.startsWith('image/')) {
      setStatus('error', 'Это не изображение', 'В буфере обмена не найдено изображение. Скопируйте скриншот и попробуйте снова.');
      return;
    }

    revokeCurrentImage();

    // Read as data URL so the source remains stable for preview and OCR.
    const reader = new FileReader();
    reader.onerror = () => {
      setStatus('error', 'Не удалось прочитать изображение', 'Попробуйте вставить скриншот ещё раз.');
    };
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) {
        setStatus('error', 'Не удалось прочитать изображение', 'Попробуйте вставить скриншот ещё раз.');
        return;
      }
      currentImageSource = dataUrl;
      preview.src = dataUrl;
      preview.classList.remove('hidden');
      placeholder.classList.add('hidden');
      dropZone.classList.add('has-image');
      clearBtn.classList.remove('hidden');
      hideResult();
      resetCopyButton();
      runOcr(dataUrl);
    };
    reader.readAsDataURL(blob);
  }

  function getImageFromClipboardEvent(event) {
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return null;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type && item.type.indexOf('image/') !== -1) {
        return item.getAsFile();
      }
    }
    return null;
  }

  async function readImageFromClipboardApi() {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      throw new Error('UNSUPPORTED');
    }
    const clipboardItems = await navigator.clipboard.read();
    for (const item of clipboardItems) {
      const imageType = item.types.find((type) => type.startsWith('image/'));
      if (imageType) {
        return await item.getType(imageType);
      }
    }
    return null;
  }

  function normalizeOcrText(text) {
    return String(text || '')
      .replace(/[oOоО]/g, '0')
      .replace(/[lI|!]/g, '1')
      .replace(/[sS]/g, '5')
      .replace(/[bB]/g, '6')
      .replace(/[зЗ]/g, '3')
      .replace(/[^\d]/g, ' ');
  }

  function extractSteamId64(text) {
    const normalized = normalizeOcrText(text);
    const matches = normalized.match(/\d{17}/g);
    if (!matches) return null;

    // Prefer the canonical SteamID64 range (starts with 7656 and is within uint64 range used by Steam).
    const preferred = matches.find((id) => /^7656\d{13}$/.test(id));
    if (preferred) return preferred;

    // Fallback: any 17-digit number that starts with 765 (common OCR miss on last digit of prefix is less likely, but safe enough)
    const loose = matches.find((id) => /^765\d{14}$/.test(id));
    if (loose) return loose;

    return null;
  }

  async function preprocessImage(source) {
    const img = await loadImage(source);
    const maxDim = 2200;
    const scale = Math.min(3, Math.max(1, maxDim / Math.max(img.width, img.height), 1200 / Math.max(img.width, img.height)));
    const width = Math.round(img.width * scale);
    const height = Math.round(img.height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return source;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    // Grayscale + contrast boost to help OCR on dark/colored screenshots.
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const contrast = 1.35;
    const intercept = 128 * (1 - contrast);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      let gray = 0.299 * r + 0.587 * g + 0.114 * b;
      gray = gray * contrast + intercept;
      gray = Math.max(0, Math.min(255, gray));
      data[i] = gray;
      data[i + 1] = gray;
      data[i + 2] = gray;
    }
    ctx.putImageData(imageData, 0, 0);

    return canvas.toDataURL('image/png');
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
      img.src = source;
    });
  }

  async function runOcr(source) {
    const jobId = ++ocrJobId;
    hideResult();
    showProgress(true);
    updateProgress(0);
    setStatus('loading', 'Распознаю скриншот…', 'Это занимает несколько секунд. Всё происходит локально в браузере.');

    try {
      if (typeof Tesseract === 'undefined' || !Tesseract.recognize) {
        throw new Error('TESSERACT_UNAVAILABLE');
      }

      let preprocessed = source;
      try {
        preprocessed = await preprocessImage(source);
      } catch (e) {
        // Fallback to original image if preprocessing fails.
        preprocessed = source;
      }

      if (jobId !== ocrJobId) return;

      const result = await Tesseract.recognize(preprocessed, 'eng', {
        tessedit_char_whitelist: '0123456789',
        classify_bln_numeric_mode: '1',
        logger: (m) => {
          if (jobId !== ocrJobId) return;
          if (m && m.status === 'recognizing text' && typeof m.progress === 'number') {
            setStatus('loading', 'Распознаю цифры…', 'Идёт распознавание текста на скриншоте.');
            updateProgress(m.progress);
          } else if (m && m.status === 'loading language traineddata') {
            setStatus('loading', 'Загружаю данные OCR…', 'Первый запуск может занять чуть больше времени.');
            if (typeof m.progress === 'number') updateProgress(m.progress * 0.3);
          } else if (m && m.status === 'initializing tesseract') {
            setStatus('loading', 'Подготовка OCR…', 'Инициализация движка распознавания.');
          }
        }
      });

      if (jobId !== ocrJobId) return;

      const text = result && result.data && result.data.text ? result.data.text : '';
      const steamId = extractSteamId64(text);

      showProgress(false);

      if (steamId) {
        showResult(steamId);
        setStatus('success', 'SteamID64 найден', 'Проверьте цифры и откройте профиль или скопируйте ID.');
      } else {
        const hint = getReadableSnippet(text);
        const detail = hint
          ? 'На скриншоте не найдено 17-значное число, начинающееся с 7656. Распознанный фрагмент: ' + hint
          : 'На скриншоте не найдено 17-значное число, начинающееся с 7656. Попробуйте более крупный и чёткий скриншот.';
        setStatus('error', 'SteamID64 не найден', detail);
      }
    } catch (err) {
      if (jobId !== ocrJobId) return;
      showProgress(false);

      if (err && err.message === 'TESSERACT_UNAVAILABLE') {
        setStatus('error', 'Не удалось загрузить OCR', 'Библиотека Tesseract.js не загрузилась. Проверьте подключение к интернету и обновите страницу.');
        return;
      }

      console.error('OCR error:', err);
      setStatus('error', 'Ошибка распознавания', 'Не удалось обработать изображение. Попробуйте другой скриншот или обновите страницу.');
    }
  }

  function getReadableSnippet(text) {
    const digits = String(text || '').replace(/\D/g, ' ').replace(/\s+/g, ' ').trim();
    if (!digits) return '';
    return digits.length > 60 ? digits.slice(0, 60) + '…' : digits;
  }

  async function handlePasteButtonClick() {
    resetCopyButton();
    try {
      const blob = await readImageFromClipboardApi();
      if (!blob) {
        setStatus('error', 'В буфере нет изображения', 'Скопируйте скриншот (не текст), затем нажмите кнопку ещё раз.');
        return;
      }
      setImageFromBlob(blob);
    } catch (err) {
      // Clipboard API may be blocked (permissions / non-secure context). Give a clear fallback.
      const isPermission = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      if (isPermission) {
        setStatus('error', 'Нет доступа к буферу обмена', 'Браузер запретил чтение буфера. Нажмите Ctrl+V на странице или разрешите доступ к буферу.');
      } else {
        setStatus('error', 'Не удалось прочитать буфер', 'Нажмите Ctrl+V на странице — это самый надёжный способ вставки.');
      }
    }
  }

  async function copySteamId() {
    const id = steamIdValue.textContent.trim();
    if (!id) return;

    try {
      await navigator.clipboard.writeText(id);
      showCopyFeedback();
      return;
    } catch (err) {
      // Fallback for environments where clipboard.writeText is restricted.
      const textarea = document.createElement('textarea');
      textarea.value = id;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'absolute';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {
        ok = false;
      }
      document.body.removeChild(textarea);

      if (ok) {
        showCopyFeedback();
      } else {
        setStatus('error', 'Не удалось скопировать', 'Скопируйте ID вручную: ' + id);
      }
    }
  }

  // Events
  document.addEventListener('paste', (event) => {
    const imageFile = getImageFromClipboardEvent(event);
    if (!imageFile) return;
    event.preventDefault();
    resetCopyButton();
    setImageFromBlob(imageFile);
  });

  pasteBtn.addEventListener('click', handlePasteButtonClick);
  clearBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    clearImage();
  });
  copyBtn.addEventListener('click', copySteamId);

  // Make the drop zone focusable target for paste convenience.
  dropZone.addEventListener('click', (event) => {
    if (event.target.closest('#clearBtn')) return;
    // Don't steal clicks; just focus so Ctrl+V is intuitive.
    dropZone.focus();
  });

  dropZone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handlePasteButtonClick();
    }
  });

  // Initial state
  setStatus('idle', 'Ожидание скриншота', 'После вставки начнётся автоматическое распознавание.');
})();
