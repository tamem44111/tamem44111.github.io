
const SAVED = 'rafeeq-lock';

export function tidy(typed) {
  const key = String(typed || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(key) ? key : '';
}

export async function stretch(key) {
  const text = (s) => new TextEncoder().encode(s);
  const from = await crypto.subtle.importKey('raw', text(key), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text('rafeeq'), iterations: 600000 }, from, 256));
}

export async function unlock(sealed, raw) {
  const bytes = new Uint8Array(sealed);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return new Response(new Blob([zip]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

const part = ({ type, text, base64 }) => new Blob([base64 === undefined ? text : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });

async function run(app, page) {
  const url = {};
  for (const f of app.order) {
    url[f] = URL.createObjectURL(part({ ...app.files[f], text: app.files[f].text.replace(/%%([^%]+)%%/g, (_, other) => url[other]) }));
  }
  const home = new URL('./', location.href), real = window.fetch.bind(window);
  window.fetch = (what, how) => {
    const at = new URL((what && what.url) || what, home);
    const own = at.href.startsWith(home.href) && app.files[at.pathname.slice(home.pathname.length)];
    return own ? Promise.resolve(new Response(part(own))) : real(what, how);
  };

  const html = new DOMParser().parseFromString(app.files[page].text, 'text/html');
  const scripts = [...html.scripts].map((s) => { s.remove(); return s.getAttribute('src'); });
  const styles = [...html.querySelectorAll('link[rel="stylesheet"], style')].map((el) => {
    const style = document.createElement('style');
    style.textContent = el.localName === 'style' ? el.textContent : app.files[el.getAttribute('href')].text;
    return style;
  });
  const wrong = [], note = (e) => wrong.push(e.message);
  document.title = html.title;
  document.documentElement.lang = html.documentElement.lang;
  document.documentElement.dir = html.documentElement.dir;
  document.querySelector('style').replaceWith(...styles);
  document.body.replaceChildren(...html.body.childNodes);
  addEventListener('error', note);
  const [first] = scripts.map((src) => new Promise((done) => {
    const s = document.createElement('script');
    s.type = 'module';
    s.async = false;
    s.onload = done;
    s.onerror = () => { wrong.push(src); done(); };
    s.src = url[src];
    document.body.append(s);
  }));
  await first;
  removeEventListener('error', note);
  if (wrong.length) throw new Error(wrong[0]);
}

function main() {
  const { app: name, page } = document.documentElement.dataset;
  const $ = (id) => document.getElementById(id);
  const kept = [...document.body.childNodes], look = document.querySelector('style');
  let saved = '', lang = (navigator.language || '').slice(0, 2);
  try {
    saved = localStorage.getItem(SAVED) || '';
    lang = JSON.parse(localStorage.getItem('rafeeq.lang')) || lang;
  } catch { }
  const ar = lang === 'ar';
  const T = ar
    ? { opening: 'جارٍ الفتح…', closed: 'هذا التطبيق خاص. اكتب المفتاح لفتحه.', label: 'المفتاح', open: 'فتح', wrong: 'المفتاح غير صحيح.', signal: 'الاتصال ضعيف. حاول مرة أخرى.', again: 'حاول مرة أخرى', failed: 'ما قدر رفيق يشتغل في هذا المتصفح.' }
    : { opening: 'Opening…', closed: 'This app is private. Enter the key to open it.', label: 'Key', open: 'Open', wrong: 'That key is not right.', signal: 'Not enough signal. Try again.', again: 'Try again', failed: 'Rafeeq could not start in this browser.' };
  document.documentElement.lang = ar ? 'ar' : 'en';
  document.documentElement.dir = ar ? 'rtl' : 'ltr';

  const say = (text, warn) => { $('say').textContent = text; $('warn').textContent = warn || ''; };
  const ask = (warn) => {
    say(T.closed, warn);
    $('key').setAttribute('aria-label', T.label);
    $('go').textContent = T.open;
    $('ask').hidden = false;
  };
  const stop = (text, why) => {
    say(text, why && why.message);
    $('key').hidden = true;
    $('go').textContent = T.again;
    $('ask').hidden = false;
    $('ask').onsubmit = (e) => { e.preventDefault(); location.reload(); };
  };

  const file = fetch(name).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))));
  file.catch(() => {});

  const open = async (raw, wrong) => {
    $('ask').hidden = true;
    const wait = setTimeout(say, 300, T.opening);
    try {
      const sealed = await file.catch(() => null);
      if (!sealed) return stop(T.signal);
      let app = null;
      try { app = await unlock(sealed, raw); } catch (e) { if (e.name !== 'OperationError') throw e; }
      if (!app) return ask(wrong);
      try { localStorage.setItem(SAVED, btoa(String.fromCharCode(...raw))); } catch { }
      clearTimeout(wait);
      await run(app, page);
    } catch (e) {
      document.querySelectorAll('style').forEach((s) => s.remove());
      document.head.append(look);
      document.body.replaceChildren(...kept);
      stop(T.failed, e);
    } finally { clearTimeout(wait); }
  };

  $('ask').onsubmit = async (e) => {
    e.preventDefault();
    const key = tidy($('key').value);
    if (!key) return ask(T.wrong);
    $('key').blur();
    open(await stretch(key), T.wrong);
  };
  if (saved) open(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)));
  else ask();
}

if (typeof document !== 'undefined') main();
