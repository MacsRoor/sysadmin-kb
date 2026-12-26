// TLS certificate (PEM) decoder view. Everything runs in the browser; the pasted text never leaves the page.
import { $, debounce } from '../../dom.js'
import { certStatus, decodePem, sha256Fingerprint } from '../../tools/x509.js'
import { codeFigure } from './ui.js'

// Self-signed demo certificate (EC P-256, example.test, 2026–2036); its private key was discarded.
const SAMPLE = `-----BEGIN CERTIFICATE-----
MIIB6TCCAZCgAwIBAgIUO2cL2/0WdyYx84KNoQuNbVtSvPkwCgYIKoZIzj0EAwIw
MTEYMBYGA1UECgwPT3Bvcm55ayBFeGFtcGxlMRUwEwYDVQQDDAxleGFtcGxlLnRl
c3QwHhcNMjYwMTAxMDAwMDAwWhcNMzYwMTAxMDAwMDAwWjAxMRgwFgYDVQQKDA9P
cG9ybnlrIEV4YW1wbGUxFTATBgNVBAMMDGV4YW1wbGUudGVzdDBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABIhMDRZsu/+0uvTFae5uj/LRxlTDqiaSS28iJhVrLNVN
Uq8XkYifLBMW+HqyKQ996hMOaqKNL7g8gxZF8iCSKJKjgYUwgYIwHQYDVR0OBBYE
FCtk+kkmBlsdgbruvuEzIjnhB1RMMB8GA1UdIwQYMBaAFCtk+kkmBlsdgbruvuEz
IjnhB1RMMA8GA1UdEwEB/wQFMAMBAf8wLwYDVR0RBCgwJoIMZXhhbXBsZS50ZXN0
ghB3d3cuZXhhbXBsZS50ZXN0hwTAAAIKMAoGCCqGSM49BAMCA0cAMEQCIC1RRMHZ
OMf/BUd01U3Gs4aUbg86T7H6NwwNZwuLTSqiAiByYo7Hqdtkfe2t0OSCND5FkqqZ
GsB6Xghp1rfX5OdtjA==
-----END CERTIFICATE-----`

const OPENSSL_HINT = `# ланцюжок сертифікатів сервера (PEM-блоки у виводі):
openssl s_client -connect example.com:443 -servername example.com -showcerts </dev/null
# або файл на сервері:
openssl x509 -in /etc/letsencrypt/live/example.com/fullchain.pem -noout -text`

const STATE_TEXT = {
  valid: (d) => `Дійсний · залишилось ${d} дн.`,
  soon: (d) => `Спливає скоро · ${d} дн.`,
  expired: (d) => `Прострочений · ${-d} дн. тому`,
  'not-yet': () => 'Ще не набув чинності',
}

const pad = (n) => String(n).padStart(2, '0')
const utc = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
const local = (d) => d.toLocaleString('uk-UA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

function el(tag, className = '', text = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function row(dl, label, ...values) {
  const dd = el('dd')
  values.filter(Boolean).forEach((v, i) => dd.append(i ? el('span', 'sub', v) : document.createTextNode(v)))
  dl.append(el('dt', '', label), dd)
  return dd
}

function certCard({ index, cert, der, error }, total) {
  const card = el('article', 'cert-card')
  const title = total > 1 ? `Сертифікат ${index + 1} з ${total}` : 'Сертифікат'
  if (error) {
    card.classList.add('is-error')
    card.append(el('h3', '', title), el('p', 'error-text', error))
    return card
  }
  const { state, daysLeft } = certStatus(cert)
  const head = el('div', 'cert-head')
  head.append(el('h3', '', `${title}: ${cert.subject.cn || cert.subject.text || '—'}`), el('span', `cert-state is-${state}`, STATE_TEXT[state](daysLeft)))
  const dl = el('dl', 'kv')
  row(dl, 'Subject', cert.subject.text || '—')
  row(dl, 'Issuer', cert.issuer.text || '—', cert.selfSigned ? 'самопідписаний' : '')
  if (cert.san.dns.length) row(dl, 'SAN DNS', cert.san.dns.join(', '))
  if (cert.san.ips.length) row(dl, 'SAN IP', cert.san.ips.join(', '))
  if (!cert.san.dns.length && !cert.san.ips.length) row(dl, 'SAN', 'немає — сучасні браузери не приймуть сертифікат лише з CN')
  row(dl, 'Чинний з', local(cert.notBefore), utc(cert.notBefore))
  row(dl, 'Чинний до', local(cert.notAfter), utc(cert.notAfter))
  row(dl, 'Ключ', cert.key, cert.ca ? 'CA: так' : cert.ca === false ? 'CA: ні' : '')
  row(dl, 'Підпис', cert.signature)
  row(dl, 'Серійний №', cert.serial)
  const fp = row(dl, 'SHA-256', 'обчислюю…')
  fp.classList.add('fp')
  sha256Fingerprint(der)
    .then((value) => { fp.textContent = value })
    .catch(() => { fp.textContent = 'недоступно (потрібен HTTPS або localhost)' })
  card.append(head, dl)
  return card
}

export function x509Tool(host) {
  host.innerHTML = `<section class="tool tool-wide"><h2>Декодер TLS-сертифіката (PEM)</h2>
    <p>Вставте один або кілька блоків <code>-----BEGIN CERTIFICATE-----</code> — розбір відбувається лише у вашому браузері, на сервер нічого не надсилається.</p>
    <div class="form-stack">
      <label class="field">PEM
        <textarea id="pem-input" rows="8" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="-----BEGIN CERTIFICATE-----&#10;MIIB…&#10;-----END CERTIFICATE-----" aria-describedby="pem-error"></textarea>
      </label>
      <div class="toolbar-row">
        <button type="button" class="btn small" id="pem-sample">Вставити приклад</button>
        <button type="button" class="btn small" id="pem-clear">Очистити</button>
        <span class="muted pem-count" id="pem-count" aria-live="polite"></span>
      </div>
      <div class="error-text" id="pem-error" role="alert"></div>
      <div class="cert-list" id="pem-out"></div>
      <details class="hint-box"><summary>Де взяти PEM</summary><div id="pem-hint"></div></details>
    </div></section>`
  const input = $('#pem-input', host)
  const hint = codeFigure('bash', 'openssl')
  hint.set(OPENSSL_HINT)
  $('#pem-hint', host).append(hint.el)

  const paint = () => {
    const text = input.value
    const out = $('#pem-out', host)
    const error = $('#pem-error', host)
    out.replaceChildren()
    error.textContent = ''
    $('#pem-count', host).textContent = ''
    input.removeAttribute('aria-invalid')
    if (!text.trim()) return
    try {
      const blocks = decodePem(text)
      $('#pem-count', host).textContent = blocks.length > 1 ? `PEM-блоків: ${blocks.length}` : ''
      out.append(...blocks.map((block) => certCard(block, blocks.length)))
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : 'Не вдалося розібрати PEM.'
      input.setAttribute('aria-invalid', 'true')
    }
  }
  input.addEventListener('input', debounce(paint, 150))
  $('#pem-sample', host).addEventListener('click', () => { input.value = SAMPLE; paint() })
  $('#pem-clear', host).addEventListener('click', () => { input.value = ''; paint(); input.focus() })
}
