(function () {
  const SDK = window.__HERMES_PLUGIN_SDK__;
  const registry = window.__HERMES_PLUGINS__;
  if (!SDK || !registry || typeof registry.register !== 'function') return;

  const React = SDK.React;
  const h = React.createElement;
  const { Card, CardHeader, CardTitle, CardContent, Button, Badge, Input, Label, Checkbox } = SDK.components;
  const API = '/api/plugins/higgsfield-embed';
  const KINDS = [
    { id: 'image', label: 'Imagen' },
    { id: 'video', label: 'Vídeo' },
    { id: 'audio', label: 'Audio' },
    { id: '3d', label: '3D' },
  ];
  const TERMINAL = ['completed', 'failed', 'error', 'cancelled'];

  // plugin_api returns 503 with a JSON detail when the Higgsfield OAuth grant
  // needs re-authorization. SDK.fetchJSON throws Error("503: <body>"), so the
  // structured payload has to be recovered from the message text.
  function authRequirement(err) {
    const message = (err && err.message) || String(err || '');
    const brace = message.indexOf('{');
    if (brace === -1) return null;
    let body;
    try { body = JSON.parse(message.slice(brace)); } catch (_error) { return null; }
    const detail = (body && body.detail) || body;
    if (!detail || detail.code !== 'mcp_auth_required') return null;
    return {
      server: detail.server || 'higgsfield',
      reason: detail.reason || 'auth',
      message: detail.message || '',
      authStartUrl: detail.auth_start_url || '/api/mcp/servers/higgsfield/auth',
    };
  }

  function dataOf(response) {
    return response && response.data !== undefined && response.data !== null ? response.data : {};
  }

  function outputUrl(item) {
    const results = item && item.results;
    return (results && (results.minUrl || results.rawUrl || results.url)) || item.url || '';
  }

  function previewUrl(item) {
    const results = item && item.results;
    return (results && (results.minUrl || results.rawUrl || results.url)) || (item && item.url) || '';
  }

  function fullUrl(item) {
    const results = item && item.results;
    return (results && (results.rawUrl || results.url || results.minUrl)) || (item && item.url) || '';
  }

  function shortId(item) {
    const raw = String((item && (item.id || item.job_id || item.jobId)) || '');
    const clean = raw.replace(/[^a-zA-Z0-9]/g, '');
    return clean ? clean.slice(0, 8) : 'item';
  }

  function stampLabel(value) {
    let millis = Date.now();
    const numeric = Number(value);
    if (value && !isNaN(numeric) && numeric > 0) millis = numeric < 100000000000 ? numeric * 1000 : numeric;
    else if (value && isNaN(numeric)) {
      const parsed = Date.parse(String(value));
      if (!isNaN(parsed)) millis = parsed;
    }
    const date = new Date(millis);
    function pad(part) { return String(part).length < 2 ? '0' + String(part) : String(part); }
    return String(date.getFullYear()) + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' + pad(date.getHours()) + pad(date.getMinutes());
  }

  function urlExtension(url) {
    const clean = String(url || '').split('?')[0].split('#')[0];
    const dot = clean.lastIndexOf('.');
    if (dot === -1) return '';
    const ext = clean.slice(dot + 1).toLowerCase();
    return /^[a-z0-9]{2,4}$/.test(ext) ? ext : '';
  }

  function downloadName(item, url) {
    const ext = urlExtension(url) || 'png';
    return 'higgsfield_' + stampLabel(item && (item.createdAt || item.created_at)) + '_' + shortId(item) + '.' + ext;
  }

  function canCopyImage() {
    return !!(window.isSecureContext && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem);
  }

  function legacyCopyText(text) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const done = document.execCommand('copy');
      document.body.removeChild(area);
      return !!done;
    } catch (_error) {
      return false;
    }
  }

  async function copyText(text) {
    if (!text) return false;
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_error) { /* cae al fallback */ }
    }
    return legacyCopyText(text);
  }

  function blobToPng(blob) {
    return new Promise(function (resolve, reject) {
      const objectUrl = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = function () {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth || image.width;
          canvas.height = image.naturalHeight || image.height;
          canvas.getContext('2d').drawImage(image, 0, 0);
          canvas.toBlob(function (converted) {
            URL.revokeObjectURL(objectUrl);
            if (converted) resolve(converted);
            else reject(new Error('No se pudo convertir la imagen a PNG'));
          }, 'image/png');
        } catch (error) {
          URL.revokeObjectURL(objectUrl);
          reject(error);
        }
      };
      image.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('No se pudo leer la imagen'));
      };
      image.src = objectUrl;
    });
  }

  async function copyImage(url) {
    if (!canCopyImage()) return false;
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    let blob = await response.blob();
    if (blob.type !== 'image/png') blob = await blobToPng(blob);
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    return true;
  }

  async function downloadBlob(url, name) {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = name;
    link.rel = 'noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 4000);
    return true;
  }

  function dateLabel(value) {
    if (!value) return '';
    const millis = Number(value) < 100000000000 ? Number(value) * 1000 : Number(value);
    return new Date(millis).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function pretty(value) {
    try {
      return JSON.stringify(value, null, 2).slice(0, 14000);
    } catch (_error) {
      return String(value);
    }
  }

  function jobIds(value) {
    const found = [];
    function visit(node, key) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(function (item) { visit(item, key); });
        return;
      }
      Object.keys(node).forEach(function (name) {
        const child = node[name];
        if ((name === 'job_id' || name === 'jobId') && typeof child === 'string') found.push(child);
        else if (name === 'id' && key === 'jobs' && typeof child === 'string') found.push(child);
        else visit(child, name);
      });
    }
    visit(value, '');
    return Array.from(new Set(found));
  }

  function HiggsfieldApp() {
    const [view, setView] = React.useState('create');
    const [kind, setKind] = React.useState('image');
    const [overview, setOverview] = React.useState({ balance: {}, workspaces: [] });
    const [connection, setConnection] = React.useState('connecting');
    const [models, setModels] = React.useState([]);
    const [modelId, setModelId] = React.useState('');
    const [prompt, setPrompt] = React.useState('');
    const [aspectRatio, setAspectRatio] = React.useState('');
    const [duration, setDuration] = React.useState('');
    const [count, setCount] = React.useState(1);
    const [payment, setPayment] = React.useState('auto');
    const [modelParams, setModelParams] = React.useState({});
    const [referenceId, setReferenceId] = React.useState('');
    const [souls, setSouls] = React.useState([]);
    const [soulId, setSoulId] = React.useState('');
    const [referenceImage, setReferenceImage] = React.useState(null);
    const [referencePreview, setReferencePreview] = React.useState('');
    const [assets, setAssets] = React.useState([]);
    const [generations, setGenerations] = React.useState([]);
    const [generationCursor, setGenerationCursor] = React.useState(null);
    const [capabilities, setCapabilities] = React.useState([]);
    const [selectedTool, setSelectedTool] = React.useState('');
    const [toolArgs, setToolArgs] = React.useState({});
    const [toolResult, setToolResult] = React.useState(null);
    const [costResult, setCostResult] = React.useState(null);
    const [submitResult, setSubmitResult] = React.useState(null);
    const [jobs, setJobs] = React.useState({});
    const [loading, setLoading] = React.useState({});
    const [error, setError] = React.useState('');
    const [authNeeded, setAuthNeeded] = React.useState(null);
    const [authPhase, setAuthPhase] = React.useState('idle');
    const [authNote, setAuthNote] = React.useState('');
    const [authCopied, setAuthCopied] = React.useState(false);
    const [lightbox, setLightbox] = React.useState(null);
    const [lightboxNote, setLightboxNote] = React.useState(null);
    const lightboxOpen = !!lightbox;

    const selectedModel = React.useMemo(function () {
      return models.find(function (item) { return item.id === modelId; }) || null;
    }, [models, modelId]);

    const creativeTools = React.useMemo(function () {
      return capabilities.filter(function (item) {
        return !item.read_only && item.name.indexOf('generate_') !== 0 && item.name !== 'media_import_url';
      });
    }, [capabilities]);

    const activeTool = React.useMemo(function () {
      return creativeTools.find(function (item) { return item.name === selectedTool; }) || null;
    }, [creativeTools, selectedTool]);

    function busy(name, value) {
      setLoading(function (current) { return Object.assign({}, current, { [name]: value }); });
    }

    async function loadOverview() {
      busy('overview', true);
      try {
        const response = await SDK.fetchJSON(API + '/overview');
        setOverview(response);
        setConnection('connected');
        setAuthNeeded(null);
        setError('');
      } catch (err) {
        const auth = authRequirement(err);
        if (auth) {
          setConnection('auth');
          setAuthNeeded(auth);
          setError('');
        } else {
          setConnection('error');
          setAuthNeeded(null);
          setError(err && err.message ? err.message : String(err));
        }
      } finally {
        busy('overview', false);
      }
    }

    // Re-authorize Higgsfield without leaving the tab. The OAuth flow itself is
    // the dashboard's own MCP flow (same routes the MCP page uses), so tokens
    // stay in Hermes' store; this only starts it and waits for the verdict.
    async function copyAuthUrl(url) {
      try {
        await navigator.clipboard.writeText(url);
      } catch (_error) {
        // Clipboard API needs a secure context; the dashboard is served over
        // plain HTTP on Tailscale, so fall back to a selection-based copy.
        const field = document.createElement('textarea');
        field.value = url;
        document.body.appendChild(field);
        field.select();
        try { document.execCommand('copy'); } catch (_ignored) { /* link stays clickable */ }
        document.body.removeChild(field);
      }
      setAuthCopied(true);
      setTimeout(function () { setAuthCopied(false); }, 2000);
    }

    async function reconnectHiggsfield() {
      if (authPhase === 'working') return;
      setAuthPhase('working');
      setAuthNote('Comprobando la conexión…');
      try {
        // A tripped circuit breaker looks like an auth failure but needs no
        // login — probe first so the user is not sent to the browser for
        // nothing.
        await SDK.fetchJSON(API + '/reconnect', { method: 'POST' });
        setAuthPhase('idle');
        setAuthNote('');
        setAuthNeeded(null);
        await loadOverview();
        await loadCapabilities();
        return;
      } catch (err) {
        if (!authRequirement(err)) {
          setAuthPhase('error');
          setAuthNote(err && err.message ? err.message : String(err));
          return;
        }
      }

      let flow;
      try {
        setAuthNote('Solicitando autorización a Higgsfield…');
        flow = await SDK.fetchJSON('/api/mcp/servers/higgsfield/auth', { method: 'POST' });
      } catch (err) {
        setAuthPhase('error');
        setAuthNote(err && err.message ? err.message : String(err));
        return;
      }

      if (flow && flow.authorization_url) {
        setAuthNote('Autoriza Hermes en la ventana de Higgsfield que se acaba de abrir.');
        const opened = window.open(flow.authorization_url, '_blank', 'noopener,noreferrer');
        setAuthNeeded(function (current) {
          return Object.assign({}, current || {}, {
            authorizationUrl: flow.authorization_url,
            popupBlocked: !opened,
          });
        });
      }

      const flowId = flow && flow.flow_id;
      if (!flowId) {
        setAuthPhase('error');
        setAuthNote((flow && flow.error) || 'Hermes no devolvió un flujo de autorización.');
        return;
      }

      // Poll the flow until the callback settles it. 150 x 2s ≈ 5 min, which
      // matches the server-side callback timeout.
      for (let attempt = 0; attempt < 150; attempt += 1) {
        await new Promise(function (resolve) { setTimeout(resolve, 2000); });
        let snapshot;
        try {
          snapshot = await SDK.fetchJSON('/api/mcp/oauth/flows/' + encodeURIComponent(flowId));
        } catch (_err) {
          continue;
        }
        if (snapshot.status === 'approved') {
          setAuthNote('Autorizado. Reconectando…');
          try {
            await SDK.fetchJSON(API + '/reconnect', { method: 'POST' });
          } catch (err) {
            setAuthPhase('error');
            setAuthNote(err && err.message ? err.message : String(err));
            return;
          }
          setAuthPhase('idle');
          setAuthNote('');
          setAuthNeeded(null);
          await loadOverview();
          await loadCapabilities();
          return;
        }
        if (snapshot.status === 'error') {
          setAuthPhase('error');
          setAuthNote(snapshot.error || 'La autorización falló.');
          return;
        }
      }
      setAuthPhase('error');
      setAuthNote('La autorización caducó. Vuelve a intentarlo.');
    }

    async function loadCapabilities() {
      try {
        const response = await SDK.fetchJSON(API + '/capabilities');
        setCapabilities(response.items || []);
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      }
    }

    async function loadSouls() {
      try {
        const response = await SDK.fetchJSON(API + '/souls');
        const payload = dataOf(response);
        setSouls(payload.items || payload.characters || payload.data || []);
      } catch (_err) {
        setSouls([]);
      }
    }

    async function uploadReference(file) {
      if (!file) return;
      if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
        setError('Adjunta una imagen PNG, JPEG o WebP.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError('La imagen no puede superar 15 MB.');
        return;
      }
      busy('upload', true);
      setError('');
      try {
        const dataUrl = await new Promise(function (resolve, reject) {
          const reader = new FileReader();
          reader.onload = function () { resolve(reader.result); };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const response = await SDK.fetchJSON(API + '/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, content_type: file.type, data: dataUrl }),
        });
        const payload = dataOf(response);
        const id = payload.id || payload.upload_id || payload.media_id || payload.uuid || payload.url || (payload.data && (payload.data.id || payload.data.url));
        if (!id) throw new Error('Higgsfield no devolvió identificador de imagen');
        setReferenceImage(String(id));
        setReferencePreview(String(dataUrl));
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy('upload', false);
      }
    }

    async function loadModels(nextKind) {
      busy('models', true);
      try {
        const response = await SDK.fetchJSON(API + '/models?kind=' + encodeURIComponent(nextKind) + '&limit=50');
        const items = dataOf(response).items || [];
        setModels(items);
        setModelId(items[0] ? items[0].id : '');
        setAspectRatio(items[0] && items[0].aspect_ratios ? items[0].aspect_ratios[0] : '');
        setDuration('');
        setModelParams({});
        setReferenceId('');
        setSoulId('');
        setReferenceImage(null);
        setReferencePreview('');
        setCostResult(null);
        setSubmitResult(null);
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy('models', false);
      }
    }

    async function loadAssets(nextKind) {
      const mediaKind = nextKind === '3d' ? 'image' : nextKind;
      if (mediaKind === '3d') return;
      busy('assets', true);
      try {
        const response = await SDK.fetchJSON(API + '/medias?kind=' + encodeURIComponent(mediaKind) + '&size=48');
        setAssets(dataOf(response).items || []);
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy('assets', false);
      }
    }

    async function loadGenerations(reset) {
      busy('library', true);
      try {
        let url = API + '/generations?kind=' + encodeURIComponent(kind) + '&size=24';
        if (!reset && generationCursor) url += '&cursor=' + encodeURIComponent(generationCursor);
        const response = await SDK.fetchJSON(url);
        const payload = dataOf(response);
        setGenerations(function (current) { return reset ? (payload.items || []) : current.concat(payload.items || []); });
        setGenerationCursor(payload.next_cursor || null);
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy('library', false);
      }
    }

    function openLightbox(items, index, itemKind) {
      setLightboxNote(null);
      setLightbox({ items: items.slice(), index: index, kind: itemKind });
    }

    function closeLightbox() {
      setLightboxNote(null);
      setLightbox(null);
    }

    function stepLightbox(delta) {
      setLightboxNote(null);
      setLightbox(function (current) {
        if (!current) return current;
        const total = (current.items || []).length;
        if (total < 2) return current;
        const next = (current.index + delta + total) % total;
        return { items: current.items, index: next, kind: current.kind };
      });
    }

    function notify(text) {
      setLightboxNote({ text: text });
    }

    React.useEffect(function () {
      if (!lightboxOpen) return undefined;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      function onKeyDown(event) {
        if (event.key === 'Escape') { event.preventDefault(); closeLightbox(); }
        else if (event.key === 'ArrowLeft') { event.preventDefault(); stepLightbox(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); stepLightbox(1); }
      }
      window.addEventListener('keydown', onKeyDown);
      return function () {
        window.removeEventListener('keydown', onKeyDown);
        document.body.style.overflow = previousOverflow;
      };
    }, [lightboxOpen]);

    React.useEffect(function () {
      if (!lightboxNote) return undefined;
      const timer = window.setTimeout(function () { setLightboxNote(null); }, 2000);
      return function () { window.clearTimeout(timer); };
    }, [lightboxNote]);

    React.useEffect(function () {
      loadOverview();
      loadCapabilities();
      loadSouls();
    }, []);

    React.useEffect(function () {
      loadModels(kind);
      loadAssets(kind);
      setGenerations([]);
      setGenerationCursor(null);
    }, [kind]);

    React.useEffect(function () {
      if (view === 'library') loadGenerations(true);
      if (view === 'assets') loadAssets(kind);
    }, [view, kind]);

    React.useEffect(function () {
      if (!creativeTools.length) return;
      if (!selectedTool || !creativeTools.some(function (item) { return item.name === selectedTool; })) {
        setSelectedTool(creativeTools[0].name);
        setToolArgs({});
      }
    }, [creativeTools, selectedTool]);

    React.useEffect(function () {
      const pending = Object.keys(jobs).filter(function (id) {
        const status = jobs[id] && String(jobs[id].status || '').toLowerCase();
        return TERMINAL.indexOf(status) === -1;
      });
      if (!pending.length) return undefined;
      let active = true;
      const timer = window.setTimeout(async function () {
        await Promise.all(pending.map(async function (id) {
          try {
            const response = await SDK.fetchJSON(API + '/jobs/' + encodeURIComponent(id));
            if (!active) return;
            const payload = dataOf(response);
            setJobs(function (current) { return Object.assign({}, current, { [id]: payload }); });
          } catch (_error) {
            return undefined;
          }
        }));
      }, 4000);
      return function () { active = false; window.clearTimeout(timer); };
    }, [jobs]);

    function changeKind(nextKind) {
      setKind(nextKind);
      setCount(1);
      setPrompt('');
      setError('');
    }

    function chooseModel(nextId) {
      const model = models.find(function (item) { return item.id === nextId; });
      setModelId(nextId);
      setAspectRatio(model && model.aspect_ratios && model.aspect_ratios[0] ? model.aspect_ratios[0] : '');
      setDuration('');
      setModelParams({});
      setReferenceId('');
      setSoulId('');
      setReferenceImage(null);
      setReferencePreview('');
      setCostResult(null);
    }

    function buildParams() {
      const params = Object.assign({}, modelParams, { model: modelId, count: kind === 'audio' ? 1 : Number(count) });
      if (prompt.trim()) params.prompt = prompt.trim();
      if (aspectRatio) params.aspect_ratio = aspectRatio;
      if (duration !== '') params.duration = Number(duration);
      if (payment === 'credits') params.use_unlim = false;
      if (payment === 'unlimited') params.use_unlim = true;
      if (referenceId && selectedModel && selectedModel.medias && selectedModel.medias[0]) {
        const role = (selectedModel.medias[0].roles || ['image'])[0];
        params.medias = [{ value: referenceId, role: role }];
      }
      if (soulId) params.soul_id = soulId;
      if (referenceImage) {
        params.image_references = [referenceImage];
        if (!params.medias) params.medias = [{ value: referenceImage, role: 'image' }];
      }
      return params;
    }

    async function submitGeneration(preflight) {
      if (!modelId) return;
      busy(preflight ? 'cost' : 'generate', true);
      setError('');
      try {
        const response = await SDK.fetchJSON(API + '/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: kind, params: buildParams(), preflight: preflight }),
        });
        const payload = dataOf(response);
        if (preflight) {
          setCostResult(payload);
        } else {
          setSubmitResult(payload);
          const ids = jobIds(payload);
          if (ids.length) {
            setJobs(function (current) {
              const next = Object.assign({}, current);
              ids.forEach(function (id) { next[id] = { id: id, status: 'queued' }; });
              return next;
            });
          }
        }
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy(preflight ? 'cost' : 'generate', false);
      }
    }

    function setExtraParam(parameter, rawValue) {
      let value = rawValue;
      if (parameter.type === 'number') value = rawValue === '' ? '' : Number(rawValue);
      setModelParams(function (current) { return Object.assign({}, current, { [parameter.name]: value }); });
    }

    function coerceToolArguments() {
      const properties = (activeTool && activeTool.input_schema && activeTool.input_schema.properties) || {};
      const result = {};
      Object.keys(toolArgs).forEach(function (name) {
        const value = toolArgs[name];
        if (value === '' || value === undefined) return;
        const schema = properties[name] || {};
        if (schema.type === 'number' || schema.type === 'integer') result[name] = Number(value);
        else if (schema.type === 'boolean') result[name] = Boolean(value);
        else if (schema.type === 'array' || schema.type === 'object' || !schema.type) result[name] = typeof value === 'string' ? JSON.parse(value) : value;
        else result[name] = value;
      });
      return result;
    }

    async function invokeCreativeTool() {
      if (!activeTool) return;
      busy('tool', true);
      setError('');
      try {
        const response = await SDK.fetchJSON(API + '/tools/' + encodeURIComponent(activeTool.name), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ arguments: coerceToolArguments() }),
        });
        setToolResult(dataOf(response));
        const ids = jobIds(dataOf(response));
        if (ids.length) {
          setJobs(function (current) {
            const next = Object.assign({}, current);
            ids.forEach(function (id) { next[id] = { id: id, status: 'queued' }; });
            return next;
          });
        }
      } catch (err) {
        setError(err && err.message ? err.message : String(err));
      } finally {
        busy('tool', false);
      }
    }

    function renderModelParameter(parameter) {
      if (['prompt', 'model', 'count', 'aspect_ratio', 'duration', 'medias', 'use_unlim'].indexOf(parameter.name) !== -1) return null;
      const value = modelParams[parameter.name] !== undefined ? modelParams[parameter.name] : (parameter.default !== undefined ? parameter.default : '');
      if (parameter.type === 'bool') {
        return h('label', { className: 'hf-check', key: parameter.name },
          h(Checkbox, {
            checked: Boolean(value),
            onCheckedChange: function (checked) { setExtraParam(parameter, Boolean(checked)); },
          }),
          h('span', null, parameter.description || parameter.name)
        );
      }
      return h('div', { className: 'hf-field', key: parameter.name },
        h(Label, { htmlFor: 'hf-param-' + parameter.name }, parameter.name.replaceAll('_', ' ')),
        parameter.options && parameter.options.length
          ? h('select', {
              id: 'hf-param-' + parameter.name,
              className: 'hf-select',
              value: value,
              onChange: function (event) { setExtraParam(parameter, event.target.value); },
            }, parameter.options.map(function (option) { return h('option', { key: option, value: option }, String(option)); }))
          : h(Input, {
              id: 'hf-param-' + parameter.name,
              type: parameter.type === 'number' ? 'number' : 'text',
              min: parameter.min,
              max: parameter.max,
              value: value,
              onChange: function (event) { setExtraParam(parameter, event.target.value); },
            }),
        parameter.description && h('small', null, parameter.description)
      );
    }

    function renderToolField(name, schema) {
      const value = toolArgs[name] === undefined ? (schema.default === undefined ? '' : schema.default) : toolArgs[name];
      const setValue = function (next) { setToolArgs(function (current) { return Object.assign({}, current, { [name]: next }); }); };
      if (schema.type === 'boolean') {
        return h('label', { className: 'hf-check', key: name },
          h(Checkbox, { checked: Boolean(value), onCheckedChange: function (checked) { setValue(Boolean(checked)); } }),
          h('span', null, name.replaceAll('_', ' '))
        );
      }
      return h('div', { className: 'hf-field', key: name },
        h(Label, { htmlFor: 'hf-tool-' + name }, name.replaceAll('_', ' ')),
        schema.enum
          ? h('select', { id: 'hf-tool-' + name, className: 'hf-select', value: value, onChange: function (event) { setValue(event.target.value); } },
              h('option', { value: '' }, 'Seleccionar…'),
              schema.enum.map(function (option) { return h('option', { key: option, value: option }, option); }))
          : (schema.type === 'object' || schema.type === 'array' || !schema.type)
            ? h('textarea', { id: 'hf-tool-' + name, className: 'hf-textarea hf-code', value: value, placeholder: schema.type === 'array' ? '[]' : '{}', onChange: function (event) { setValue(event.target.value); } })
            : h(Input, { id: 'hf-tool-' + name, type: schema.type === 'number' || schema.type === 'integer' ? 'number' : 'text', value: value, onChange: function (event) { setValue(event.target.value); } }),
        schema.description && h('small', null, schema.description)
      );
    }

    function renderMedia(item, itemKind) {
      const url = previewUrl(item);
      if (!url) return h('div', { className: 'hf-media-empty' }, item.status || item.type || 'Sin vista previa');
      if (itemKind === 'video') return h('video', { src: url, controls: true, preload: 'metadata' });
      if (itemKind === 'audio') return h('div', { className: 'hf-audio' }, h('audio', { src: url, controls: true }));
      if (itemKind === '3d') return h('a', { className: 'hf-3d-link', href: url, target: '_blank', rel: 'noreferrer' }, 'Abrir modelo GLB ↗');
      return h('img', { src: url, alt: (item.params && item.params.prompt) || 'Generación Higgsfield', loading: 'lazy' });
    }

    function renderCreate() {
      const durations = (selectedModel && selectedModel.durations) || [];
      const parameters = (selectedModel && selectedModel.parameters) || [];
      const requiresPrompt = kind === 'audio';
      return h('div', { className: 'hf-workspace' },
        h(Card, { className: 'hf-config-card' },
          h(CardHeader, null,
            h(CardTitle, null, 'Nueva generación'),
            h('p', { className: 'hf-subtle' }, 'Formulario adaptado al catálogo MCP de Higgsfield.')
          ),
          h(CardContent, { className: 'hf-form' },
            h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-model' }, 'Modelo'),
              h('select', { id: 'hf-model', className: 'hf-select', value: modelId, disabled: loading.models, onChange: function (event) { chooseModel(event.target.value); } },
                models.map(function (model) { return h('option', { key: model.id, value: model.id }, model.name + ' · ' + model.provider_name); }))
            ),
            selectedModel && h('div', { className: 'hf-model-note' },
              h('strong', null, selectedModel.name),
              h('span', null, selectedModel.description),
              h('div', { className: 'hf-tag-row' }, (selectedModel.tags || []).slice(0, 6).map(function (tag) { return h(Badge, { key: tag, tone: 'secondary' }, tag); }))
            ),
            h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-prompt' }, requiresPrompt ? 'Texto / prompt obligatorio' : 'Prompt'),
              h('textarea', { id: 'hf-prompt', className: 'hf-textarea', value: prompt, rows: 6, placeholder: kind === 'audio' ? 'Texto a convertir en voz o descripción de audio…' : 'Describe el resultado que quieres crear…', onChange: function (event) { setPrompt(event.target.value); } })
            ),
            kind === 'image' && h('div', { className: 'hf-reference-panel' },
              h('div', { className: 'hf-field' },
                h(Label, { htmlFor: 'hf-soul' }, 'Soul / personaje'),
                h('select', { id: 'hf-soul', className: 'hf-select', value: soulId, onChange: function (event) { setSoulId(event.target.value); } },
                  h('option', { value: '' }, souls.length ? 'Sin Soul personalizado' : 'No hay Souls disponibles'),
                  souls.map(function (soul) {
                    const id = soul.id || soul.soul_id || soul.character_id || soul.uuid;
                    return h('option', { key: id, value: id }, (soul.name || soul.title || 'Soul') + ' · ' + String(id).slice(0, 8));
                  })
                ),
                h('small', null, 'Souls existentes de Higgsfield; el ID se envía como soul_id.')
              ),
              souls.find(function (soul) { return String(soul.id || soul.soul_id || soul.character_id || soul.uuid) === String(soulId); }) && h('div', { className: 'hf-soul-preview' }, (function () {
                const soul = souls.find(function (item) { return String(item.id || item.soul_id || item.character_id || item.uuid) === String(soulId); });
                const image = soul.preview_url || soul.image_url || soul.thumbnail_url || soul.avatar_url || (soul.preview && (soul.preview.url || soul.preview.rawUrl));
                return image ? h('img', { src: image, alt: soul.name || 'Soul seleccionado' }) : null;
              })()),
              h('div', { className: 'hf-field' },
                h(Label, { htmlFor: 'hf-reference-upload' }, 'Imagen de referencia'),
                h(Input, { id: 'hf-reference-upload', type: 'file', accept: 'image/png,image/jpeg,image/webp', disabled: loading.upload, onChange: function (event) { uploadReference(event.target.files && event.target.files[0]); } }),
                referencePreview && h('div', { className: 'hf-upload-preview' }, h('img', { src: referencePreview, alt: 'Referencia adjunta' }), h('span', null, loading.upload ? 'Subiendo…' : 'Referencia lista para generar')),
                h('small', null, 'Soul V2 admite una imagen; se sube a Higgsfield y se reutiliza mediante su ID.')
              )
            ),
            selectedModel && selectedModel.aspect_ratios && selectedModel.aspect_ratios.length > 0 && h('div', { className: 'hf-field' },
              h(Label, null, 'Formato'),
              h('div', { className: 'hf-choice-row' }, selectedModel.aspect_ratios.map(function (ratio) {
                return h('button', { key: ratio, type: 'button', className: 'hf-choice' + (aspectRatio === ratio ? ' is-active' : ''), onClick: function () { setAspectRatio(ratio); } }, ratio);
              }))
            ),
            durations.length > 0 && h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-duration' }, 'Duración'),
              h('select', { id: 'hf-duration', className: 'hf-select', value: duration, onChange: function (event) { setDuration(event.target.value); } },
                h('option', { value: '' }, 'Predeterminada'),
                durations.map(function (seconds) { return h('option', { key: seconds, value: seconds }, seconds + ' s'); }))
            ),
            kind !== 'audio' && h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-count' }, 'Variantes'),
              h(Input, { id: 'hf-count', type: 'number', min: 1, max: 4, value: count, onChange: function (event) { setCount(Math.max(1, Math.min(4, Number(event.target.value) || 1))); } })
            ),
            parameters.map(renderModelParameter),
            selectedModel && selectedModel.medias && selectedModel.medias.length > 0 && h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-reference' }, 'Referencia desde recursos'),
              h('select', { id: 'hf-reference', className: 'hf-select', value: referenceId, onChange: function (event) { setReferenceId(event.target.value); } },
                h('option', { value: '' }, 'Sin referencia'),
                assets.map(function (asset) { return h('option', { key: asset.id, value: asset.id }, asset.id.slice(0, 8) + ' · ' + dateLabel(asset.created_at)); }))
            ),
            h('div', { className: 'hf-field' },
              h(Label, { htmlFor: 'hf-payment' }, 'Forma de consumo'),
              h('select', { id: 'hf-payment', className: 'hf-select', value: payment, onChange: function (event) { setPayment(event.target.value); } },
                h('option', { value: 'auto' }, 'Preguntar si hay generaciones ilimitadas'),
                h('option', { value: 'credits' }, 'Usar créditos'),
                h('option', { value: 'unlimited' }, 'Usar ilimitadas')
              )
            ),
            h('div', { className: 'hf-action-row' },
              h(Button, { outlined: true, disabled: !modelId || loading.cost, onClick: function () { submitGeneration(true); } }, loading.cost ? 'Calculando…' : 'Calcular coste'),
              h(Button, { disabled: !modelId || (requiresPrompt && !prompt.trim()) || loading.generate, onClick: function () { submitGeneration(false); } }, loading.generate ? 'Enviando…' : 'Generar')
            )
          )
        ),
        h('section', { className: 'hf-result-column' },
          h(Card, null,
            h(CardHeader, null, h(CardTitle, null, 'Resultado y trabajos')),
            h(CardContent, { className: 'hf-result-content' },
              !costResult && !submitResult && Object.keys(jobs).length === 0 && h('div', { className: 'hf-empty' }, 'Calcula coste o inicia una generación. El resultado aparecerá aquí.'),
              costResult && h('div', { className: 'hf-result-block' }, h('strong', null, 'Estimación'), h('pre', null, pretty(costResult))),
              submitResult && h('div', { className: 'hf-result-block' }, h('strong', null, 'Respuesta Higgsfield'), h('pre', null, pretty(submitResult))),
              Object.keys(jobs).map(function (id) {
                const item = jobs[id] || {};
                const status = item.status || item.state || 'queued';
                return h('div', { className: 'hf-job', key: id },
                  h('div', null, h('strong', null, id.slice(0, 12)), h('span', null, status)),
                  h(Badge, { tone: String(status).toLowerCase() === 'completed' ? 'secondary' : 'outline' }, status),
                  fullUrl(item) && h('a', { href: fullUrl(item), target: '_blank', rel: 'noreferrer' }, 'Abrir resultado ↗')
                );
              })
            )
          ),
          selectedModel && h(Card, null,
            h(CardHeader, null, h(CardTitle, null, 'Capacidades del modelo')),
            h(CardContent, { className: 'hf-specs' },
              h('div', null, h('span', null, 'Proveedor'), h('strong', null, selectedModel.provider_name)),
              h('div', null, h('span', null, 'Tipo'), h('strong', null, selectedModel.output_type)),
              h('div', null, h('span', null, 'Créditos'), h('strong', null, selectedModel.credits_per_unit || 'Según configuración')),
              h('div', null, h('span', null, 'Ilimitadas'), h('strong', null, selectedModel.supports_unlim ? 'Compatible' : 'No'))
            )
          )
        )
      );
    }

    function renderGallery(items, itemKind, emptyText) {
      if (!items.length && !loading.library && !loading.assets) return h('div', { className: 'hf-empty hf-empty-large' }, emptyText);
      return h('div', { className: 'hf-gallery' }, items.map(function (item, index) {
        const cardKind = item.type || itemKind;
        const inline = cardKind === 'video' || cardKind === 'audio';
        return h(Card, { key: item.id, className: 'hf-media-card' },
          h('div', {
            className: 'hf-media-preview' + (inline ? '' : ' hf-media-preview-clickable'),
            role: inline ? undefined : 'button',
            tabIndex: inline ? undefined : 0,
            title: inline ? undefined : 'Ampliar',
            onClick: inline ? undefined : function () { openLightbox(items, index, itemKind); },
            onKeyDown: inline ? undefined : function (event) {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openLightbox(items, index, itemKind); }
            }
          },
            renderMedia(item, cardKind),
            h('button', {
              type: 'button',
              className: 'hf-media-zoom',
              'aria-label': 'Ampliar',
              title: 'Ampliar',
              onClick: function (event) { event.stopPropagation(); openLightbox(items, index, itemKind); }
            }, '⤢')
          ),
          h(CardContent, { className: 'hf-media-meta' },
            h('div', null, h('strong', null, item.model || item.type || itemKind), h(Badge, { tone: 'secondary' }, item.status || 'recurso')),
            item.params && item.params.prompt && h('p', null, item.params.prompt),
            h('small', null, dateLabel(item.createdAt || item.created_at)),
            fullUrl(item) && h('a', { href: fullUrl(item), target: '_blank', rel: 'noreferrer' }, 'Abrir original ↗')
          )
        );
      }));
    }

    function renderLibrary() {
      return h('section', null,
        h('div', { className: 'hf-section-head' },
          h('div', null, h('h2', null, 'Biblioteca'), h('p', null, 'Generaciones completadas en Higgsfield.')),
          h(Button, { outlined: true, disabled: loading.library, onClick: function () { loadGenerations(true); } }, loading.library ? 'Cargando…' : 'Actualizar')
        ),
        renderGallery(generations, kind, 'Todavía no hay generaciones de este tipo.'),
        generationCursor && h('div', { className: 'hf-load-more' }, h(Button, { outlined: true, disabled: loading.library, onClick: function () { loadGenerations(false); } }, 'Cargar más'))
      );
    }

    function renderAssets() {
      return h('section', null,
        h('div', { className: 'hf-section-head' },
          h('div', null, h('h2', null, 'Recursos'), h('p', null, 'Medios confirmados reutilizables como referencia.')),
          h(Button, { outlined: true, disabled: loading.assets, onClick: function () { loadAssets(kind); } }, loading.assets ? 'Cargando…' : 'Actualizar')
        ),
        renderGallery(assets, kind === '3d' ? 'image' : kind, 'No hay recursos disponibles para este tipo.')
      );
    }

    function renderTools() {
      const properties = (activeTool && activeTool.input_schema && activeTool.input_schema.properties) || {};
      return h('div', { className: 'hf-tools-layout' },
        h('aside', { className: 'hf-tool-list' }, creativeTools.map(function (tool) {
          return h('button', { key: tool.name, className: 'hf-tool-button' + (selectedTool === tool.name ? ' is-active' : ''), onClick: function () { setSelectedTool(tool.name); setToolArgs({}); setToolResult(null); } },
            h('strong', null, tool.title),
            h('span', null, tool.name)
          );
        })),
        h(Card, { className: 'hf-tool-panel' },
          activeTool ? h(React.Fragment, null,
            h(CardHeader, null, h(CardTitle, null, activeTool.title), h('p', { className: 'hf-subtle' }, activeTool.description)),
            h(CardContent, { className: 'hf-form' },
              Object.keys(properties).map(function (name) { return renderToolField(name, properties[name]); }),
              !Object.keys(properties).length && h('div', { className: 'hf-empty' }, 'Esta herramienta no necesita parámetros.'),
              h('p', { className: 'hf-warning' }, 'La ejecución puede consumir créditos. Solo se enviará al pulsar el botón.'),
              h(Button, { disabled: loading.tool, onClick: invokeCreativeTool }, loading.tool ? 'Ejecutando…' : 'Ejecutar herramienta'),
              toolResult && h('div', { className: 'hf-result-block' }, h('strong', null, 'Resultado'), h('pre', null, pretty(toolResult)))
            )
          ) : h(CardContent, null, h('div', { className: 'hf-empty' }, 'Cargando herramientas MCP…'))
        )
      );
    }

    function renderLightboxMedia(item, itemKind, url) {
      if (!url) return h('div', { className: 'hf-lightbox-empty' }, item.status || item.type || 'Sin vista previa');
      if (itemKind === 'video') return h('video', { className: 'hf-lightbox-video', src: url, controls: true, preload: 'metadata' });
      if (itemKind === 'audio') return h('div', { className: 'hf-lightbox-audio' }, h('audio', { src: url, controls: true }));
      if (itemKind === '3d') return h('a', { className: 'hf-lightbox-3d', href: url, target: '_blank', rel: 'noreferrer' }, 'Abrir modelo GLB ↗');
      return h('img', { className: 'hf-lightbox-image', src: url, alt: (item.params && item.params.prompt) || 'Generación Higgsfield' });
    }

    async function runLightboxAction(action, okText, failText) {
      try {
        const done = await action();
        notify(done === false ? failText : okText);
      } catch (err) {
        notify(failText + (err && err.message ? ' (' + err.message + ')' : ''));
      }
    }

    function renderLightbox() {
      if (!lightbox) return null;
      const items = lightbox.items || [];
      const item = items[lightbox.index];
      if (!item) return null;
      const itemKind = item.type || lightbox.kind || 'image';
      const url = fullUrl(item);
      const promptText = (item.params && item.params.prompt) || '';
      const isImage = itemKind !== 'video' && itemKind !== 'audio' && itemKind !== '3d';
      const imageClipboard = isImage && canCopyImage();
      const actions = [];
      if (url) {
        actions.push(h(Button, {
          key: 'download', size: 'sm', outlined: true,
          onClick: function () {
            runLightboxAction(function () { return downloadBlob(url, downloadName(item, url)); }, '¡Descargado!', 'No se pudo descargar');
          }
        }, 'Descargar'));
      }
      if (url && imageClipboard) {
        actions.push(h(Button, {
          key: 'copy-image', size: 'sm', outlined: true,
          onClick: function () {
            runLightboxAction(function () { return copyImage(url); }, '¡Imagen copiada!', 'No se pudo copiar la imagen');
          }
        }, 'Copiar imagen'));
      }
      if (url) {
        actions.push(h(Button, {
          key: 'copy-url', size: 'sm', outlined: true,
          onClick: function () {
            runLightboxAction(function () { return copyText(url); }, '¡URL copiada!', 'No se pudo copiar la URL');
          }
        }, 'Copiar URL'));
      }
      if (promptText) {
        actions.push(h(Button, {
          key: 'copy-prompt', size: 'sm', outlined: true,
          onClick: function () {
            runLightboxAction(function () { return copyText(promptText); }, '¡Prompt copiado!', 'No se pudo copiar el prompt');
          }
        }, 'Copiar prompt'));
      }
      if (url) {
        actions.push(h('a', { key: 'open', className: 'hf-lightbox-link', href: url, target: '_blank', rel: 'noreferrer' }, 'Abrir original ↗'));
      }
      return h('div', {
        className: 'hf-lightbox-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Vista ampliada',
        onClick: function (event) { if (event.target === event.currentTarget) closeLightbox(); }
      },
        h('div', { className: 'hf-lightbox-shell', onClick: function (event) { event.stopPropagation(); } },
          h('div', { className: 'hf-lightbox-topbar' },
            h('div', { className: 'hf-lightbox-title' },
              h('strong', null, item.model || itemKind),
              h('span', null, dateLabel(item.createdAt || item.created_at))
            ),
            h('span', { className: 'hf-lightbox-count' }, String(lightbox.index + 1) + ' / ' + String(items.length)),
            h('button', { type: 'button', className: 'hf-lightbox-close', 'aria-label': 'Cerrar', title: 'Cerrar (Esc)', onClick: closeLightbox }, '✕')
          ),
          h('div', { className: 'hf-lightbox-stage' },
            items.length > 1 && h('button', { type: 'button', className: 'hf-lightbox-nav hf-lightbox-prev', 'aria-label': 'Anterior', onClick: function () { stepLightbox(-1); } }, '‹'),
            h('div', { className: 'hf-lightbox-media' }, renderLightboxMedia(item, itemKind, url)),
            items.length > 1 && h('button', { type: 'button', className: 'hf-lightbox-nav hf-lightbox-next', 'aria-label': 'Siguiente', onClick: function () { stepLightbox(1); } }, '›')
          ),
          promptText && h('p', { className: 'hf-lightbox-prompt' }, promptText),
          h('div', { className: 'hf-lightbox-actions' },
            actions,
            lightboxNote && h('span', { className: 'hf-lightbox-note' }, lightboxNote.text)
          ),
          isImage && !imageClipboard && h('p', { className: 'hf-lightbox-hint' }, 'Copiar imagen requiere HTTPS; usa «Copiar URL» o «Descargar».')
        )
      );
    }

    const selectedWorkspace = overview.workspaces.find(function (item) { return item.is_selected; }) || overview.workspaces[0] || {};
    return h('main', { className: 'hf-app', 'aria-labelledby': 'hf-title' },
      h('header', { className: 'hf-hero' },
        h('div', null,
          h('div', { className: 'hf-eyebrow' }, h('span', { className: 'hf-mark' }, 'H'), 'HIGGSFIELD MCP STUDIO'),
          h('h1', { id: 'hf-title' }, 'Crea sin salir de Hermes'),
          h('p', null, 'Aplicación nativa conectada al MCP de Higgsfield. Sin navegador remoto.')
        ),
        h('div', { className: 'hf-stats' },
          h('div', null, h('span', null, 'Estado'), h(Badge, { tone: connection === 'error' || connection === 'auth' ? 'destructive' : 'secondary' }, connection === 'connected' ? 'Conectado' : connection === 'auth' ? 'Sesión caducada' : connection === 'error' ? 'Error MCP' : 'Conectando…')),
          h('div', null, h('span', null, 'Créditos'), h('strong', null, overview.balance.credits !== undefined ? Number(overview.balance.credits).toFixed(2) : '—')),
          h('div', null, h('span', null, 'Plan'), h('strong', null, overview.balance.subscription_plan_type || '—')),
          h('div', null, h('span', null, 'Workspace'), h('strong', null, selectedWorkspace.name || selectedWorkspace.type || '—'))
        )
      ),
      authNeeded && h('div', { className: 'hf-alert hf-alert-auth', role: 'alert' },
        h('div', { className: 'hf-alert-body' },
          h('strong', null, authNeeded.reason === 'transport'
            ? 'Higgsfield no responde'
            : 'Higgsfield necesita que vuelvas a enlazar tu cuenta'),
          h('span', null, authNote || (authNeeded.reason === 'transport'
            ? 'La conexión MCP está caída. Reconectar la reintenta y, si hace falta autorización, abre el enlace de Higgsfield.'
            : 'La autorización OAuth de Higgsfield ha caducado. Reconectar abre el enlace para volver a enlazar la cuenta.')),
          authNeeded.authorizationUrl && h('div', { className: 'hf-auth-link' },
            h('a', {
              href: authNeeded.authorizationUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
            }, authNeeded.popupBlocked
              ? 'El navegador bloqueó la ventana — abrir el enlace de autorización'
              : 'Abrir el enlace de autorización manualmente'),
            // Remote/Tailscale sessions may want to finish the login on another
            // device; the URL is single-use and expires with the flow.
            h(Button, {
              size: 'sm',
              outlined: true,
              onClick: function () { copyAuthUrl(authNeeded.authorizationUrl); },
            }, authCopied ? 'Copiado' : 'Copiar enlace')
          )
        ),
        h(Button, {
          size: 'sm',
          onClick: reconnectHiggsfield,
          disabled: authPhase === 'working',
        }, authPhase === 'working' ? 'Reconectando…' : 'Reconectar Higgsfield')
      ),
      error && h('div', { className: 'hf-alert', role: 'alert' }, h('strong', null, 'Higgsfield no respondió'), h('span', null, error), h(Button, { size: 'sm', outlined: true, onClick: function () { setError(''); loadOverview(); } }, 'Reintentar')),
      h('nav', { className: 'hf-nav', 'aria-label': 'Secciones Higgsfield' },
        [['create', 'Crear'], ['library', 'Biblioteca'], ['assets', 'Recursos'], ['tools', 'Herramientas']].map(function (item) {
          return h('button', { key: item[0], className: view === item[0] ? 'is-active' : '', onClick: function () { setView(item[0]); } }, item[1]);
        })
      ),
      view !== 'tools' && h('div', { className: 'hf-kind-switch' }, KINDS.map(function (item) {
        return h('button', { key: item.id, className: kind === item.id ? 'is-active' : '', onClick: function () { changeKind(item.id); } }, item.label);
      })),
      h('div', { className: 'hf-main' }, view === 'create' ? renderCreate() : view === 'library' ? renderLibrary() : view === 'assets' ? renderAssets() : renderTools()),
      renderLightbox()
    );
  }

  registry.register('higgsfield-embed', HiggsfieldApp);
})();
