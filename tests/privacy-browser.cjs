// Browser regression checks using Chrome CDP and Node built-ins. No real form submissions.
// node tests/privacy-browser.cjs [--real-ga] [--screenshots] [--swiper-only | --contact-only | --navigation-only | --policy-only]
// Optional MJVT_SCREENSHOTS directory; --swiper-only also writes comparable layout metrics there.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const chromePath = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(file => fs.existsSync(file));
if (!chromePath) throw Error('Chrome no está disponible. Define CHROME_PATH con la ruta de un navegador instalado.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mjvt-privacy-chrome-'));
if (process.argv.includes('--screenshots') && !process.env.MJVT_SCREENSHOTS) {
  process.env.MJVT_SCREENSHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'mjvt-privacy-review-'));
  console.log('Capturas: ' + process.env.MJVT_SCREENSHOTS);
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (req.method !== 'GET' || pathname.split('/').some(part => part.startsWith('.'))) { res.writeHead(403); res.end(); return; }
  const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
  fs.readFile(file, (error, content) => {
    res.writeHead(error ? 404 : 200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(error ? 'Not found' : content);
  });
});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let chrome;
let nextId = 0;
const pending = new Map();
const events = [];
const errors = [];
let session;
let origin;
let realGa = false;
let buffer = '';
let closing = false;
const decoder = new (require('node:string_decoder').StringDecoder)('utf8');
const mockGa = `(() => {
 const disabled = () => window['ga-disable-G-W0ETPFC8LH'];
 const collect = event => { if (!disabled()) fetch('https://www.google-analytics.com/g/collect?tid=G-W0ETPFC8LH&en=' + event, {mode:'no-cors'}); };
 const process = args => { if (args[0] === 'config' && !disabled()) {
   document.cookie = '_ga=mock; Path=/'; document.cookie = '_ga_W0ETPFC8LH=mock; Path=/'; collect('page_view');
 }};
 const queue = window.dataLayer || [];
 queue.forEach(process);
 const push = queue.push;
 queue.push = function(...items) { items.forEach(process); return push.apply(this, items); };
 window.__fakeMeasure = () => collect('user_engagement');
 window.__gaMock = true;
})();`;

function command(method, params = {}, sessionId = session) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); },
      method === 'Page.captureScreenshot' ? 45000 : 15000);
    timer.unref();
    pending.set(id, { resolve, reject, timer });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
}

async function receive(message) {
  if (message.id) {
    const item = pending.get(message.id);
    if (item) {
      clearTimeout(item.timer); pending.delete(message.id);
      message.error ? item.reject(Error(JSON.stringify(message.error))) : item.resolve(message.result);
    }
    return;
  }
  if (closing) return;
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ': ' + (message.params.exceptionDetails.exception?.description || ''));
  if (message.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = message.params;
  events.push({ url: request.url, method: request.method, postData: request.postData || '' });
  // FormSubmit is always intercepted, including --real-ga. Never transmit fixtures.
  const hostname = new URL(request.url).hostname;
  if (hostname === 'formsubmit.co' || hostname.endsWith('.formsubmit.co')) {
    await command('Fetch.fulfillRequest', {
      requestId, responseCode: request.method === 'POST' ? 303 : 403,
      responseHeaders: request.method === 'POST'
        ? [{ name:'Location', value:origin + '/thanks.html' }, { name:'Cache-Control', value:'no-store' }]
        : [{ name:'Content-Type', value:'text/plain; charset=utf-8' }],
      body: Buffer.from(request.method === 'POST' ? '' : 'FormSubmit blocked by local test').toString('base64')
    });
    return;
  }
  if (request.url.startsWith(origin + '/')) {
    await command('Fetch.continueRequest', { requestId }); return;
  }
  const isTag = /^https:\/\/www\.googletagmanager\.com\/gtag\/(js|destination)\?/.test(request.url);
  if (isTag && realGa) {
    await command('Fetch.continueRequest', { requestId }); return;
  }
  const isCollect = /google-analytics\.com|doubleclick\.net/.test(request.url);
  let body = isTag ? mockGa : '';
  let type = isTag ? 'text/javascript' : 'text/css';
  if (request.url.includes('mindicador.cl')) {
    type = 'application/json';
    body = JSON.stringify({ uf: {valor:40000}, dolar:{valor:950}, dolar_intercambio:{valor:950}, euro:{valor:1000}, ipc:{valor:0.4}, utm:{valor:65000}, ivp:{valor:41000}, imacec:{valor:2}, serie:[{valor:40000}] });
  }
  await command('Fetch.fulfillRequest', {
    requestId, responseCode: isCollect ? 204 : 200,
    responseHeaders: [{name:'Content-Type', value:type}, {name:'Access-Control-Allow-Origin', value:'*'}],
    ...(isCollect ? {} : { body: Buffer.from(body).toString('base64') })
  });
}

async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

async function until(expression, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return;
    await delay(80);
  }
  throw Error('Browser condition failed: ' + expression);
}

async function go(page, expectPrivacy = true) {
  await command('Page.navigate', { url: origin + page });
  await delay(100);
  await until(`location.href === ${JSON.stringify(origin + page)} && document.readyState === 'complete'${expectPrivacy ? ' && !!window.MJVTPrivacy' : ''}`);
  await delay(150);
}
const tags = () => events.filter(item => /googletagmanager\.com\/gtag\//.test(item.url));
const collects = () => events.filter(item => /google-analytics\.com.*collect/.test(item.url));
async function screenshot(name) {
  if (!process.env.MJVT_SCREENSHOTS) return;
  const result = await command('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(process.env.MJVT_SCREENSHOTS, {recursive:true});
  fs.writeFileSync(path.join(process.env.MJVT_SCREENSHOTS, name), Buffer.from(result.data, 'base64'));
}

async function press(key, code, number, text = '', modifiers = 0, settle = 450) {
  await command('Input.dispatchKeyEvent', {
    type: text ? 'keyDown' : 'rawKeyDown', key, code, modifiers,
    windowsVirtualKeyCode: number, nativeVirtualKeyCode: number,
    ...(text ? { text, unmodifiedText: text } : {})
  });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: number });
  await delay(settle); // Allow the site's existing smooth scrolling to finish.
}
const tab = (backwards = false) => press('Tab', 'Tab', 9, '', backwards ? 8 : 0);
const enter = () => press('Enter', 'Enter', 13, '\r');

async function focusVisible(label) {
  const result = await evaluate(`(() => {
    const a = document.activeElement;
    const r = a.getBoundingClientRect();
    // A wrapped inline link has multiple rectangles; its overall center may be whitespace.
    const fragments = Array.from(a.getClientRects()).map(rect => {
      const top=Math.max(0,rect.top), bottom=Math.min(innerHeight,rect.bottom);
      const left=Math.max(0,rect.left), right=Math.min(innerWidth,rect.right);
      if (bottom<=top || right<=left) return null;
      const above=document.elementFromPoint((left+right)/2,(top+bottom)/2);
      return !!above && (above===a || a.contains(above));
    }).filter(value=>value!==null);
    return { visible:fragments.length>0, uncovered:fragments.length>0 && fragments.every(Boolean),
      keyboardFocus: a.matches(':focus-visible'), id: a.id || a.textContent.trim().slice(0,40),
      top:r.top, bottom:r.bottom };
  })()`);
  assert.ok(result.visible && result.uncovered && result.keyboardFocus, label + ': ' + JSON.stringify(result));
}

async function frameStyles() {
  return evaluate(`(() => {
    const selectors=['.header-container','.header .logo img','.navmenu a','.header .btn-getstarted','.mobile-nav-toggle','.footer','.footer .copyright','.footer .social-links a','.footer .privacy-links'];
    return selectors.map(selector=>{
      const element=document.querySelector(selector), style=getComputedStyle(element);
      const result={selector};
      for(const key of ['display','color','backgroundColor','fontFamily','fontSize','fontWeight','lineHeight','padding','margin','borderRadius','gap']) result[key]=style[key];
      if(selector==='.header-container' || selector==='.header .logo img') {
        const rect=element.getBoundingClientRect();
        result.width=Math.round(rect.width); result.height=Math.round(rect.height);
      }
      return result;
    });
  })()`);
}

async function clickControl(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
  await delay(450);
  const point = await evaluate(`(() => {
    const r=document.querySelector(${JSON.stringify(selector)}).getClientRects()[0];
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await command('Input.dispatchMouseEvent', {type:'mousePressed',...point,button:'left',clickCount:1});
  await command('Input.dispatchMouseEvent', {type:'mouseReleased',...point,button:'left',clickCount:1});
  await delay(450);
}

async function checkPrivacyFooter(width, page) {
  const policy = '.footer .privacy-links a[href="/privacidad.html"]';
  const preferences = '.footer .privacy-links button[data-privacy-settings]';
  const reference = '.footer .copyright a';
  const selectors = await evaluate(`Array.from(document.querySelectorAll('.footer .copyright a,.footer .privacy-links a,.footer .privacy-links button,.footer .social-links a')).map((e,i)=>{e.dataset.footerCheck=i;return '[data-footer-check="'+i+'"]';})`);
  const label = page + ' a ' + width + 'px';
  const moveAway = () => command('Input.dispatchMouseEvent', {type:'mouseMoved',x:0,y:0});
  const style = selector => evaluate(`(() => {
    const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e);
    // Resolve CSS Color 4/color-mix() and alpha into sRGB before calculating WCAG contrast.
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const rgba=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].map((v,i)=>i===3?v/255:v);};
    const composite=(front,back)=>front.slice(0,3).map((v,i)=>v*front[3]+back[i]*(1-front[3]));
    let background=[255,255,255];const ancestors=[];
    for(let node=e;node;node=node.parentElement)ancestors.push(node);
    for(const ancestor of ancestors.reverse()) {
      background=composite(rgba(getComputedStyle(ancestor).backgroundColor),background);
    }
    const luminance=rgb=>rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const contrast=color=>{const a=luminance(composite(rgba(color),background)),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);};
    return {color:s.color,decoration:s.textDecorationLine,transitionProperty:s.transitionProperty,
      transitionDuration:s.transitionDuration,transitionTimingFunction:s.transitionTimingFunction,
      hovered:e.matches(':hover'),contrast:contrast(s.color),outlineContrast:contrast(s.outlineColor),
      outlineStyle:s.outlineStyle,outlineWidth:parseFloat(s.outlineWidth),
      social:e.closest('.social-links')!==null,borderContrast:contrast(s.borderTopColor)};
  })()`);
  const hover = async selector => {
    const point=await evaluate(`(() => {
      const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`);
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await delay(350); // Observe the completed existing 0.3s transition, not an intermediate color.
    const hovered=await style(selector);
    assert.equal(hovered.hovered,true,'Actual pointer hover '+selector+' '+label);
    return hovered;
  };
  await evaluate(`document.activeElement.blur();document.querySelector('.footer').scrollIntoView({block:'end',behavior:'instant'})`);
  await moveAway(); await delay(350);
  const original=await style(reference);
  for (const selector of selectors) {
    const normal=await style(selector);
    assert.ok(normal.contrast>=4.5,'Normal footer contrast >=4.5 '+selector+' '+label+': '+normal.contrast);
    if(normal.social) assert.ok(normal.borderContrast>=3,'Social border contrast >=3 '+label+': '+normal.borderContrast);
  }
  for (const selector of [policy,preferences]) {
    const normal=await style(selector);
    assert.equal(normal.decoration,'none','No permanent underline '+selector+' '+label);
    assert.equal(normal.color,original.color,'Shared normal footer color '+selector+' '+label);
    for(const property of ['transitionProperty','transitionDuration','transitionTimingFunction']) {
      assert.equal(normal[property],original[property],'Shared footer '+property+' '+selector+' '+label);
    }
  }
  const originalHover=await hover(reference);
  assert.notEqual(originalHover.color,original.color,'The original footer changes color on hover '+label);
  for(const selector of selectors) {
    const hovered=await hover(selector);
    assert.equal(hovered.color,originalHover.color,'Shared footer hover color '+selector+' '+label);
    assert.equal(hovered.decoration,'none','No hover underline '+selector+' '+label);
    assert.ok(hovered.contrast>=4.5,'Hover footer contrast >=4.5 '+selector+' '+label+': '+hovered.contrast);
  }

  await moveAway();
  await evaluate(`document.querySelector(${JSON.stringify(selectors[0])}).focus()`);
  // Establish keyboard modality and traverse every link/control in actual footer DOM order.
  await press('Tab','Tab',9,'',0,120); await press('Tab','Tab',9,'',8,120);
  for(const selector of selectors) {
    assert.equal(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(selector)})`),true,
      'Keyboard reaches '+selector+' '+label);
    await focusVisible('Footer '+selector+' '+label);
    const focused=await style(selector);
    assert.notEqual(focused.outlineStyle,'none','Keyboard outline '+selector+' '+label);
    assert.ok(focused.outlineWidth>=3,'Visible keyboard outline '+selector+' '+label);
    assert.ok(focused.outlineContrast>=3,'Keyboard outline contrast >=3 '+selector+' '+label+': '+focused.outlineContrast);
    assert.ok(focused.contrast>=4.5,'Focused footer text contrast >=4.5 '+selector+' '+label);
    if(selector!==selectors.at(-1)) await press('Tab','Tab',9,'',0,120);
  }
  await evaluate('document.activeElement.blur()');
  await moveAway();
}

const navButton = '.navmenu .toggle-dropdown';
const navParent = '.navmenu .dropdown > a';
const navSubmenu = '#navmenu-mini-soluciones';
const navEnter = () => press('Enter','Enter',13,'\r',0,120);
const navSpace = () => press(' ','Space',32,' ',0,120);
const navTab = backwards => press('Tab','Tab',9,'',backwards?8:0,120);
const navEscape = () => press('Escape','Escape',27,'',0,120);

async function checkNavigation(width, page, thorough = false) {
  const label=page+' a '+width+'px';
  const mobile=width<1200;
  const expanded=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-expanded')`);
  const submenuVisible=()=>evaluate(`!!document.querySelector('${navSubmenu}').getClientRects().length && getComputedStyle(document.querySelector('${navSubmenu}')).visibility!=='hidden'`);
  const activeIs=selector=>evaluate(`document.activeElement===document.querySelector(${JSON.stringify(selector)})`);
  const links=await evaluate(`Array.from(document.querySelectorAll('${navSubmenu} a')).map((e,i)=>'${navSubmenu} li:nth-child('+(i+1)+') a')`);
  const closedFocus=async message=>assert.equal(await evaluate(`(() => {
    const e=document.activeElement;
    return e!==document.body && !!e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
  })()`),true,'Closing navigation keeps a visible focused control '+message+' '+label);
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
  await evaluate(`window.scrollTo({top:0,behavior:'instant'});document.activeElement.blur()`);
  assert.equal(await evaluate(`document.documentElement.classList.contains('navmenu-enhanced')`),true,'Progressive navigation initialized '+label);
  assert.equal(await expanded(navButton),'false','Initially collapsed submenu '+label);
  assert.equal(await submenuVisible(),false,'Collapsed submenu is hidden '+label);
  if(mobile) {
    assert.equal(await expanded('.mobile-nav-toggle'),'false');
    assert.equal(await evaluate(`document.querySelector('#navmenu-links').getClientRects().length`),0);
    await evaluate(`document.querySelector('.mobile-nav-toggle').focus()`);
    await navEnter();
    assert.equal(await expanded('.mobile-nav-toggle'),'true');
    assert.equal(await activeIs('#navmenu a'),true,'Keyboard opening focuses first main link '+label);
    await focusVisible('Mobile main navigation '+label);
  }
  await evaluate(`document.querySelector('${navParent}').focus()`);
  await navTab();
  assert.equal(await activeIs(navButton),true,'Tab reaches a separate native disclosure button '+label);
  await focusVisible('Submenu disclosure '+label);
  const beforeSpace=await evaluate('scrollY');
  await navSpace();
  assert.equal(await expanded(navButton),'true','Space opens submenu once '+label);
  assert.equal(await submenuVisible(),true,'Open submenu is visible '+label);
  assert.equal(await evaluate('scrollY'),beforeSpace,'Native disclosure Space does not scroll page '+label);
  for(const link of links) {
    await navTab();
    assert.equal(await activeIs(link),true,'Tab reaches '+link+' '+label);
    await focusVisible('Submenu link '+label);
  }
  if(page==='/') await screenshot('navigation-submenu-'+width+'.png');
  await navTab(true);
  assert.equal(await activeIs(links.at(-2)),true,'Shift+Tab traverses submenu '+label);
  await navEscape();
  assert.equal(await expanded(navButton),'false','Escape closes submenu '+label);
  assert.equal(await submenuVisible(),false,'Closed submenu is not rendered '+label);
  assert.equal(await activeIs(navButton),true,'Escape returns focus to submenu button '+label);
  await closedFocus('Escape submenu');
  if(mobile) assert.equal(await expanded('.mobile-nav-toggle'),'true','Submenu Escape keeps main menu open '+label);
  await navEnter();
  assert.equal(await expanded(navButton),'true','Enter opens submenu once '+label);
  await navEnter();
  assert.equal(await expanded(navButton),'false','Enter closes submenu once '+label);
  assert.equal(await submenuVisible(),false);
  // Tabbing past a collapsed disclosure must skip all hidden submenu links.
  await navTab();
  const closedTabState=await evaluate(`(() => {
    const list=document.querySelector('${navSubmenu}'), button=document.querySelector('${navButton}');
    return {inside:!!document.activeElement.closest('${navSubmenu}'),focused:document.activeElement.outerHTML,
      expanded:button.getAttribute('aria-expanded'),listClass:list.className,
      visibility:getComputedStyle(list).visibility,hovered:list.parentElement.matches(':hover')};
  })()`);
  assert.equal(closedTabState.inside,false,'Hidden links stay out of Tab order '+label+': '+JSON.stringify(closedTabState));
  await closedFocus('Tab past collapsed submenu');
  if(mobile) {
    await navEscape();
    assert.equal(await expanded('.mobile-nav-toggle'),'false');
    assert.equal(await activeIs('.mobile-nav-toggle'),true,'Escape returns focus to main menu button '+label);
    await closedFocus('Escape main menu');
    await navSpace();
    assert.equal(await expanded('.mobile-nav-toggle'),'true','Space opens main menu '+label);
    await evaluate(`document.querySelector('.mobile-nav-toggle').focus()`);
    await navSpace();
    assert.equal(await expanded('.mobile-nav-toggle'),'false','Space closes main menu '+label);
    // Leave the open navigation in normal Tab order without trapping focus behind the overlay.
    await navEnter();
    await evaluate(`document.querySelector('${navButton}').focus()`);await navEnter();
    await evaluate(`document.querySelector(${JSON.stringify(links.at(-1))}).focus()`);
    await navTab();
    assert.equal(await activeIs('.mobile-nav-toggle'),true,'Tab leaves submenu for main toggle '+label);
    await navTab();
    assert.equal(await activeIs('.header .btn-getstarted'),true,'Tab reaches the next header link '+label);
    assert.equal(await expanded('.mobile-nav-toggle'),'false','Leaving navigation closes the overlay '+label);
    assert.equal(await expanded(navButton),'false','Leaving navigation closes the submenu '+label);
    await focusVisible('Tab beyond mobile navigation '+label);
  }

  if(!mobile) {
    await evaluate('document.activeElement.blur()');
    const rect=await evaluate(`(() => {const r=document.querySelector('${navParent}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',...rect});
    await delay(350);
    assert.equal(await expanded(navButton),'true','Desktop hover reports expanded state '+label);
    assert.equal(await submenuVisible(),true);
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
    await delay(350);
    assert.equal(await expanded(navButton),'false','Leaving desktop menu reports collapsed state '+label);
    assert.equal(await submenuVisible(),false);
  }

  if(thorough && mobile) {
    await clickControl('.mobile-nav-toggle');
    await clickControl(navButton);
    assert.equal(await expanded(navButton),'true','Mouse opens submenu '+label);
    await clickControl(navButton);
    assert.equal(await expanded(navButton),'false','Mouse closes submenu '+label);
    await command('Emulation.setTouchEmulationEnabled',{enabled:true});
    const touch=async selector=>{
      const point=await evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,radiusX:3,radiusY:3,force:1,id:1}]});
      await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await delay(200);
    };
    await touch(navButton);assert.equal(await expanded(navButton),'true','Touch opens submenu '+label);
    await touch(navButton);assert.equal(await expanded(navButton),'false','Touch closes submenu '+label);
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await evaluate(`document.querySelector('${navButton}').focus()`);await navEnter();await navTab();
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x:5,y:700,button:'left',clickCount:1});
    await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:5,y:700,button:'left',clickCount:1});
    await delay(200);
    assert.equal(await expanded('.mobile-nav-toggle'),'false','Outside click closes main menu '+label);
    assert.equal(await expanded(navButton),'false');
    await closedFocus('outside click');
    await evaluate(`document.querySelector('.mobile-nav-toggle').focus()`);await navEnter();
    await evaluate(`document.querySelector('${navButton}').focus()`);await navEnter();await navTab();
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await delay(250);
    assert.equal(await expanded(navButton),'false','Resize clears stale disclosure state '+label);
    await closedFocus('resize to desktop');
    await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false});
    await delay(250);
    assert.equal(await expanded('.mobile-nav-toggle'),'false','Resize to mobile closes main menu '+label);
    assert.equal(await activeIs('.mobile-nav-toggle'),true,'Resize moves hidden navigation focus to visible toggle '+label);
    await closedFocus('resize to mobile');
    // Follow a real submenu destination locally with the keyboard; no remote form or measurement.
    await navEnter();await evaluate(`document.querySelector('${navButton}').focus()`);await navEnter();await navTab();
    await navEnter();
    await until(`location.pathname==='/que-comer.html' && document.readyState==='complete' && !!window.MJVTPrivacy`);
    await go(page);
  }
  await evaluate('document.activeElement.blur()');
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
}

async function checkNavigationWithoutScripts() {
  const pages=['/','/privacidad.html','/thanks.html','/que-comer.html','/calculadora-proteinas.html','/valores-economicos.html'];
  await command('Emulation.setScriptExecutionDisabled',{value:true});
  for(const width of [1280,390,320]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false});
    for(const page of pages) {
      await go(page,false);
      // Desktop fallback discloses on native focus-within; mobile fallback is expanded in flow.
      await evaluate(`document.querySelector('${navParent}').focus()`);
      await delay(350);
      const state=await evaluate(`(() => {
        const visible=e=>!!e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
        const links=Array.from(document.querySelectorAll('#navmenu a'));
        return {enhanced:document.documentElement.classList.contains('navmenu-enhanced'),
          allLinksVisible:links.length===7 && links.every(visible),
          buttonsHidden:Array.from(document.querySelectorAll('.mobile-nav-toggle,.toggle-dropdown')).every(e=>!visible(e)),
          submenuVisible:visible(document.querySelector('${navSubmenu}')),
          staticMobileHeader:innerWidth>=1200 || getComputedStyle(document.querySelector('#header')).position==='static',
          overflow:document.documentElement.scrollWidth>innerWidth};
      })()`);
      assert.deepEqual(state,{enhanced:false,allLinksVisible:true,buttonsHidden:true,submenuVisible:true,staticMobileHeader:true,overflow:false},'Usable no-JS navigation '+page+' '+width);
      await evaluate(`document.querySelector('${navParent}').focus()`);await navTab();
      assert.equal(await evaluate(`document.activeElement===document.querySelector('${navSubmenu} a')`),true,'No-JS Tab reaches submenu '+page+' '+width);
      await focusVisible('No-JS submenu '+page+' '+width);
      if(page==='/') await screenshot('navigation-no-js-'+width+'.png');
      if(page==='/') {
        const destinations=await evaluate(`['hero','sobre_mi','servicios'].map(id=>{
          const elements=Array.from(document.querySelectorAll('#'+id+' [data-aos]'));
          return {id,count:elements.length,usable:elements.every(e=>{
            const s=getComputedStyle(e);
            return Number(s.opacity)===1 && s.visibility==='visible' && s.pointerEvents!=='none' && s.transform==='none';
          })};
        })`);
        assert.ok(destinations.every(item=>item.count>0 && item.usable),
          'No-JS section destinations remain visible and usable '+width+': '+JSON.stringify(destinations));
      }
    }
    console.log('PASS: navegación sin JavaScript visible, sin controles inertes, con Tab al submenú y sin overflow en las seis páginas a '+width+'px.');
  }
  await command('Emulation.setScriptExecutionDisabled',{value:false});
  await go('/');
  assert.equal(tags().length,0);assert.equal(collects().length,0);
}

async function checkPolicyDesign() {
  const legal='.privacy-document .policy-heading,.privacy-document .policy-content';
  const scrollSettled=async label=>{
    let last=await evaluate('scrollY');
    let stableSince=Date.now();
    const deadline=Date.now()+5000;
    while(Date.now()<deadline) {
      await delay(80);
      const current=await evaluate('scrollY');
      if(Math.abs(current-last)>.5)stableSince=Date.now();
      else if(Date.now()-stableSince>=300)return;
      last=current;
    }
    throw Error('Policy anchor scroll did not settle: '+label);
  };
  const contents=`(() => {
    const roots=Array.from(document.querySelectorAll(${JSON.stringify(legal)}));
    return roots.flatMap(root=>Array.from(root.querySelectorAll('h1,h2,p,ul,li,a')).map(e=>({
      tag:e.tagName,text:e.textContent.replace(/\\s+/g,' ').trim(),
      ...(e.matches('a')?{href:e.getAttribute('href'),target:e.getAttribute('target'),rel:e.getAttribute('rel')}:{}),
      ...(e.matches('h2')?{id:e.id}:{})
    })));
  })()`;
  const isVisible=`e=>{
    if(!e.getClientRects().length)return false;
    for(let node=e;node;node=node.parentElement){
      const s=getComputedStyle(node);
      if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0)return false;
    }
    return true;
  }`;
  const style=selector=>evaluate(`(() => {
    const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const rgba=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].map((v,i)=>i===3?v/255:v);};
    const composite=(front,back)=>front.slice(0,3).map((v,i)=>v*front[3]+back[i]*(1-front[3]));
    let backgrounds=[[255,255,255]];const ancestors=[];
    for(let node=e;node;node=node.parentElement)ancestors.push(node);
    for(const ancestor of ancestors.reverse()){
      const computed=getComputedStyle(ancestor);
      backgrounds=backgrounds.map(background=>composite(rgba(computed.backgroundColor),background));
      // The intro card uses a gradient: test its computed sRGB endpoints, not just background-color.
      const stops=computed.backgroundImage.startsWith('linear-gradient(')
        ?computed.backgroundImage.match(/(?:color|rgba?|hsla?|oklab|oklch|lab|lch)\\([^)]*\\)|#[\\da-f]{3,8}/gi):null;
      if(stops?.length)backgrounds=backgrounds.flatMap(background=>stops.map(stop=>composite(rgba(stop),background)));
    }
    const luminance=rgb=>rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const contrast=color=>Math.min(...backgrounds.map(background=>{const a=luminance(composite(rgba(color),background)),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));
    return {contrast:contrast(s.color),outlineContrast:contrast(s.outlineColor),
      outlineWidth:parseFloat(s.outlineWidth),outlineStyle:s.outlineStyle,hovered:e.matches(':hover')};
  })()`);
  let original;
  await command('Emulation.setEmulatedMedia',{media:'',features:[]});
  await command('Emulation.setScriptExecutionDisabled',{value:false});
  await go('/privacidad.html');await evaluate('localStorage.clear()');events.length=0;
  for(const scripts of [true,false]) {
    await command('Emulation.setScriptExecutionDisabled',{value:!scripts});
    for(const width of [1280,390,320]) {
      const label=width+'px '+(scripts?'con':'sin')+' JavaScript';
      await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false});
      await go('/privacidad.html',scripts);
      const current=await evaluate(contents);
      if(!original)original=current;
      else assert.deepEqual(current,original,'Complete policy text and original links across layouts '+label);
      for(const [tag,count]of [['H1',1],['H2',6],['P',26],['UL',2],['LI',10],['A',5]]) {
        assert.equal(current.filter(e=>e.tag===tag).length,count,'Complete legal '+tag+' '+label);
      }
      const state=await evaluate(`(() => {
        const visible=${isVisible};
        const nav=document.querySelector('.privacy-document nav.sidebar-nav');
        const links=Array.from(nav.querySelectorAll('.nav-links a'));
        const headings=Array.from(document.querySelectorAll('.policy-section .section-content>h2'));
        const ids=Array.from(document.querySelectorAll('[id]')).map(e=>e.id);
        const sidebar=nav.getBoundingClientRect(),content=document.querySelector('.policy-content').getBoundingClientRect();
        const all=Array.from(document.querySelectorAll('.policy-heading h1,.policy-heading p,.policy-content p,.policy-content li,.policy-content h2'));
        return {ariaLabel:nav.getAttribute('aria-label'),links:links.map(e=>({href:e.getAttribute('href'),text:e.textContent.trim()})),
          headings:headings.map(e=>({id:e.id,text:e.textContent.trim(),tabindex:e.getAttribute('tabindex')})),
          uniqueIds:new Set(ids).size===ids.length,allVisible:all.every(visible),
          sections:document.querySelectorAll('.policy-section').length,
          labelledSections:Array.from(document.querySelectorAll('.policy-section')).every(e=>e.getAttribute('aria-labelledby')===e.querySelector('h2').id),
          hiddenNumbers:Array.from(document.querySelectorAll('.section-number')).length===6&&Array.from(document.querySelectorAll('.section-number')).every(e=>e.getAttribute('aria-hidden')==='true'),
          overflow:document.documentElement.scrollWidth>innerWidth,
          sticky:getComputedStyle(nav).position==='sticky',stacked:sidebar.bottom<=content.top+1,
          sideBySide:sidebar.right<=content.left+1};
      })()`);
      assert.equal(state.ariaLabel,'Índice de la política de privacidad',label);
      assert.equal(state.links.length,6,'Six real policy index links '+label);
      assert.deepEqual(state.links,state.headings.map(h=>({href:'#'+h.id,text:h.text})),'Index mirrors exact headings '+label);
      assert.ok(state.headings.every(h=>h.id&&h.tabindex==='-1'),'Native focusable anchor targets '+label);
      assert.equal(state.sections,6);assert.equal(state.labelledSections,true,label);
      assert.equal(state.hiddenNumbers,true,'Decorative section numbers hidden from accessibility tree '+label);
      assert.equal(state.uniqueIds,true,'Unique document IDs '+label);
      assert.equal(state.allVisible,true,'Every legal paragraph and list item remains visible '+label);
      assert.equal(state.overflow,false,'No horizontal overflow '+label);
      assert.equal(width===1280?state.sideBySide:state.stacked,true,'Sidebar responsive geometry '+label);
      if(width===1280)assert.equal(state.sticky,true,'Desktop sidebar stays available '+label);
      await evaluate(`window.scrollTo({top:0,behavior:'instant'})`);await delay(400);
      await screenshot('policy-design-'+width+'-'+(scripts?'js':'no-js')+'-top.png');
      if(scripts&&width<600) {
        await evaluate(`document.querySelector('.privacy-document .sidebar-nav').scrollIntoView({block:'start',behavior:'instant'})`);
        await scrollSettled('mobile index snapshot '+width+'px');
        await screenshot('policy-design-'+width+'-js-index.png');
      }

      const links='.privacy-document .sidebar-nav .nav-links a';
      await evaluate(`(() => {const first=document.querySelector(${JSON.stringify(links)});first.scrollIntoView({block:'center',behavior:'instant'});first.focus({preventScroll:true});})()`);
      await navTab();
      assert.equal(await evaluate(`document.activeElement===document.querySelectorAll(${JSON.stringify(links)})[1]`),true,'Tab follows index order '+label);
      await navTab(true);
      assert.equal(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(links)})`),true,'Shift+Tab returns through index '+label);
      await focusVisible('First index link '+label);
      for(let i=1;i<6;i++) {
        await navTab();
        assert.equal(await evaluate(`document.activeElement===document.querySelectorAll(${JSON.stringify(links)})[${i}]`),true,'Tab reaches every index link '+i+' '+label);
        await focusVisible('Index Tab '+i+' '+label);
      }
      for(let i=4;i>=0;i--) {
        await navTab(true);
        assert.equal(await evaluate(`document.activeElement===document.querySelectorAll(${JSON.stringify(links)})[${i}]`),true,'Shift+Tab reaches every index link '+i+' '+label);
        await focusVisible('Index Shift+Tab '+i+' '+label);
      }
      for(let i=0;i<6;i++) {
        const link='.privacy-document .sidebar-nav .nav-links li:nth-child('+(i+1)+') a';
        await evaluate(`(() => {const link=document.querySelector(${JSON.stringify(link)});link.scrollIntoView({block:'center',behavior:'instant'});link.focus({preventScroll:true});})()`);
        await focusVisible('Index link '+i+' '+label);
        const focused=await style(link);
        assert.ok(focused.contrast>=4.5,'Index focused text contrast >=4.5 '+label+': '+focused.contrast);
        assert.ok(focused.outlineWidth>=2&&focused.outlineStyle!=='none'&&focused.outlineContrast>=3,
          'Visible index focus outline >=3:1 '+label+': '+JSON.stringify(focused));
        await enter();await scrollSettled('index '+i+' '+label);
        const target=await evaluate(`(() => {
          const anchor=document.querySelector(${JSON.stringify(link)}),heading=document.getElementById(anchor.hash.slice(1));
          const r=heading.getBoundingClientRect(),header=document.querySelector('#header'),s=getComputedStyle(header);
          return {hash:location.hash,expected:anchor.hash,focused:document.activeElement===heading,
            visible:r.top>=0&&r.bottom<=innerHeight,top:r.top,
            headerBottom:s.position==='fixed'||s.position==='sticky'?header.getBoundingClientRect().bottom:0};
        })()`);
        assert.equal(target.hash,target.expected,'Native index navigation '+label);
        assert.equal(target.focused,true,'Native anchor transfers focus to heading '+label);
        assert.equal(target.visible,true,'Heading scrolls fully into viewport '+label+': '+JSON.stringify(target));
        assert.ok(target.top>=target.headerBottom,'Anchor is below fixed navbar '+label+': '+JSON.stringify(target));
        if(i===1)await screenshot('policy-design-'+width+'-'+(scripts?'js':'no-js')+'-section.png');
      }

      // Resolve actual alpha-composited colors, including the cards, section numbers and hover states.
      const textSelectors=await evaluate(`Array.from(document.querySelectorAll('.policy-heading h1,.policy-heading p,.sidebar-nav .nav-header span,.policy-intro-card p,.policy-section h2,.policy-section p,.policy-section li,.policy-section code,.section-number')).map((e,i)=>{e.dataset.policyContrast=i;return '[data-policy-contrast="'+i+'"]';})`);
      for(const selector of textSelectors) {
        const normal=await style(selector);
        assert.ok(normal.contrast>=4.5,'Policy text contrast >=4.5 '+selector+' '+label+': '+normal.contrast);
      }
      const allLinks=await evaluate(`Array.from(document.querySelectorAll('.privacy-document .sidebar-nav a,.privacy-document .policy-content a')).map((e,i)=>{e.dataset.policyLink=i;return '[data-policy-link="'+i+'"]';})`);
      for(const selector of allLinks) {
        await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
        await evaluate(`document.activeElement.blur();document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
        await delay(350);
        const normal=await style(selector);
        assert.ok(normal.contrast>=4.5,'Normal policy link contrast >=4.5 '+label+': '+normal.contrast);
        const point=await evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)}),r=Array.from(e.getClientRects()).find(r=>r.height&&r.top>=0&&r.bottom<=innerHeight);return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await delay(350);
        const hovered=await style(selector);
        assert.equal(hovered.hovered,true,'Actual policy link hover '+label);
        assert.ok(hovered.contrast>=4.5,'Hover policy link contrast >=4.5 '+label+': '+hovered.contrast);
      }
      await command('Emulation.setEmulatedMedia',{media:'print',features:[]});
      const print=await evaluate(`(() => {
        const visible=${isVisible};
        const legal=Array.from(document.querySelectorAll('.policy-heading h1,.policy-heading p,.policy-content p,.policy-content li,.policy-content h2'));
        return {allVisible:legal.every(visible),paragraphs:document.querySelectorAll('.policy-heading p,.policy-content p').length,
          listItems:document.querySelectorAll('.policy-content li').length,
          clipped:legal.some(e=>{for(let n=e;n&&n!==document.documentElement;n=n.parentElement){const s=getComputedStyle(n);if(['fixed','sticky'].includes(s.position)||(['hidden','clip'].includes(s.overflowY)&&n.scrollHeight>n.clientHeight+1))return true;}return false;})};
      })()`);
      assert.deepEqual(print,{allVisible:true,paragraphs:26,listItems:10,clipped:false},'Complete printable legal content '+label);
      if(width===1280&&scripts&&process.env.MJVT_SCREENSHOTS) {
        const pdf=await command('Page.printToPDF',{printBackground:true,preferCSSPageSize:true});
        const bytes=Buffer.from(pdf.data,'base64');assert.ok(bytes.length>1000&&bytes.subarray(0,4).toString()==='%PDF','Print artifact generated');
        fs.writeFileSync(path.join(process.env.MJVT_SCREENSHOTS,'policy-design-print.pdf'),bytes);
      }
      await command('Emulation.setEmulatedMedia',{media:'',features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      const reduced=await evaluate(`(() => {
        const elements=Array.from(document.querySelectorAll('.privacy-document .policy-heading,.privacy-document .policy-heading *,.privacy-document .policy-layout,.privacy-document .policy-layout *'));
        const durations=value=>value.split(',').every(v=>parseFloat(v)===0);
        return {matches:matchMedia('(prefers-reduced-motion: reduce)').matches,
          scroll:getComputedStyle(document.documentElement).scrollBehavior,
          motionless:elements.every(e=>{const s=getComputedStyle(e);return durations(s.transitionDuration)&&durations(s.animationDuration);})};
      })()`);
      assert.deepEqual(reduced,{matches:true,scroll:'auto',motionless:true},'Reduced motion respects policy navigation '+label+': '+JSON.stringify(reduced));
      await command('Emulation.setEmulatedMedia',{media:'',features:[]});
      assert.equal(tags().length,0);assert.equal(collects().length,0);
      console.log('PASS: política '+label+', texto/enlaces íntegros, índice/Tab/Shift+Tab/Enter, foco, navbar, contraste AA, impresión y movimiento reducido.');
    }
  }
  await command('Emulation.setScriptExecutionDisabled',{value:false});
  await command('Emulation.setEmulatedMedia',{media:'',features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const scrollInstrumentation=await command('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    const scrollTo=window.scrollTo;
    window.__policyScrollCalls=[];
    window.scrollTo=function(...args){
      window.__policyScrollCalls.push(typeof args[0]==='object'&&args[0]!==null
        ?{behavior:args[0].behavior,top:args[0].top}:{top:args[1]});
      return Reflect.apply(scrollTo,this,args);
    };
  })()`});
  try {
    for(const width of [1280,320]) {
      await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false});
      // Start a new document; changing only the fragment would skip the load handler under test.
      await command('Page.navigate',{url:'about:blank'});
      await until(`location.href==='about:blank' && document.readyState==='complete'`);
      const url=origin+'/privacidad.html#contacto';
      await command('Page.navigate',{url});
      await until(`location.href===${JSON.stringify(url)} && document.readyState==='complete' && !!window.MJVTPrivacy && Array.isArray(window.__policyScrollCalls) && window.__policyScrollCalls.length>0`);
      await scrollSettled('direct contact hash with reduced motion '+width+'px');
      const direct=await evaluate(`(() => {
        const heading=document.getElementById('contacto'),r=heading.getBoundingClientRect();
        const header=document.querySelector('#header'),headerStyle=getComputedStyle(header);
        const margin=parseFloat(getComputedStyle(heading).scrollMarginTop)||0;
        const padding=parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0;
        const expected=heading.offsetTop-Math.max(margin,padding);
        return {reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
          scroll:getComputedStyle(document.documentElement).scrollBehavior,
          calls:window.__policyScrollCalls,
          correction:window.__policyScrollCalls.some(call=>call.behavior==='instant'&&Math.abs(call.top-expected)<=1),
          top:r.top,bottom:r.bottom,height:innerHeight,
          headerBottom:headerStyle.position==='fixed'||headerStyle.position==='sticky'?header.getBoundingClientRect().bottom:0};
      })()`);
      assert.equal(direct.reduced,true,'Reduced motion enabled for direct policy hash '+width);
      assert.equal(direct.scroll,'auto','CSS avoids smooth native hash navigation '+width);
      assert.equal(direct.correction,true,'Load hash correction uses instant scrolling '+width+': '+JSON.stringify(direct.calls));
      assert.equal(direct.calls.some(call=>call.behavior==='smooth'),false,'No programmatic smooth scrolling with reduced motion '+width+': '+JSON.stringify(direct.calls));
      assert.ok(direct.top>=direct.headerBottom&&direct.bottom<=direct.height,
        'Direct hash heading remains fully visible below navbar '+width+': '+JSON.stringify(direct));
      assert.equal(tags().length,0);assert.equal(collects().length,0);
      await screenshot('policy-design-'+width+'-reduced-direct-contact.png');
      console.log('PASS: política '+width+'px, carga directa #contacto con movimiento reducido, corrección instantánea y encabezado bajo navbar.');
    }
  } finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:scrollInstrumentation.identifier});
  }
  await command('Emulation.setEmulatedMedia',{media:'',features:[]});
  await go('/');
  assert.deepEqual(errors,[],'No policy design JavaScript exceptions');
}

async function checkContact() {
  const checkbox = '#autorizacion-contacto';
  const form = 'form.php-email-form';
  const policy = '#contact-privacy a[href="/privacidad.html#contacto"]';
  const declaration = 'Autorizo a María José Villasante — MJVT Estrategia Digital a tratar los datos que envío exclusivamente para responder mi consulta.';
  const authorizationError = 'Para enviar tu consulta, debes autorizar el tratamiento de tus datos personales';
  const fixture = {name:'Prueba local',email:'prueba@example.invalid',subject:'Comprobación local',message:'Mensaje ficticio de prueba sin datos personales de terceros.'};
  const submissions = () => events.filter(item => new URL(item.url).hostname === 'formsubmit.co' && item.method === 'POST');
  const fill = () => evaluate(`(() => {
    const values=${JSON.stringify(fixture)};
    for(const [id,value] of Object.entries(values)) document.getElementById(id).value=value;
  })()`);
  const assertAuthorizationValidity = async (scripts, checked, label, fromChange = false) => {
    // Observe state synchronously in the native change listener, before another task or submission.
    const state = await evaluate(`(() => {
      const c=document.querySelector('${checkbox}');
      return ${fromChange && scripts ? 'window.__authorizationChanges.at(-1)' : "{checked:c.checked,valid:c.validity.valid,missing:c.validity.valueMissing,custom:c.validity.customError,message:c.validationMessage}"};
    })()`);
    assert.equal(state.checked,checked,label);
    assert.equal(state.valid,checked,label);
    assert.equal(state.missing,!checked,label);
    assert.equal(state.custom,scripts && !checked,label);
    if (checked) assert.equal(state.message,'',label);
    else if (scripts) assert.equal(state.message,authorizationError,label);
    else assert.ok(state.message.length>0,'Native required fallback: '+label);
  };
  await go('/');
  await evaluate('localStorage.clear()');
  await command('Network.clearBrowserCookies');
  events.length=0;

  for (const scripts of [true,false]) {
    await command('Emulation.setScriptExecutionDisabled',{value:!scripts});
    for (const width of [1280,390,320]) {
      const suffix=width+'px '+(scripts ? 'con JS' : 'sin JS');
      await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:width<600});
      await command('Emulation.setTouchEmulationEnabled',{enabled:width<600});
      await go('/',scripts);
      const before=submissions().length;
      const initial=await evaluate(`(() => {
        const c=document.querySelector('${checkbox}'), f=document.querySelector('${form}');
        const label=document.querySelector('label[for="autorizacion-contacto"]'), link=document.querySelector(${JSON.stringify(policy)});
        const preloader=document.querySelector('#preloader');
        return {checked:c.checked,defaultChecked:c.defaultChecked,required:c.required,missing:c.validity.valueMissing,
          disabled:c.disabled,name:c.name,value:c.value,label:label.textContent.trim(),
          policyOutsideLabel:!label.contains(link),policy:link.getAttribute('href'),
          formMethod:f.method,formAction:f.action,noValidate:f.noValidate,
          buttonDisabled:f.querySelector('[type=submit]').disabled,
          preloaderBlocks:!!preloader && getComputedStyle(preloader).display!=='none',
          privacyReady:!!window.MJVTPrivacy,overflow:document.documentElement.scrollWidth>innerWidth};
      })()`);
      assert.deepEqual(initial,{checked:false,defaultChecked:false,required:true,missing:true,disabled:false,
        name:'autorizacion_contacto',value:declaration,label:declaration,policyOutsideLabel:true,
        policy:'/privacidad.html#contacto',formMethod:'post',formAction:'https://formsubmit.co/07209e018a1f7fad06770ae123690175',
        noValidate:false,buttonDisabled:false,preloaderBlocks:false,privacyReady:scripts,overflow:false},suffix);
      if(scripts) assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`),false);
      await assertAuthorizationValidity(scripts,false,'Initially required '+suffix);
      if(scripts) await evaluate(`(() => {
        window.__authorizationChanges=[];
        const c=document.querySelector('${checkbox}');
        c.addEventListener('change',()=>window.__authorizationChanges.push({checked:c.checked,valid:c.validity.valid,
          missing:c.validity.valueMissing,custom:c.validity.customError,message:c.validationMessage}));
      })()`);
      await fill();

      // Each normal submission path must apply native constraint validation.
      await clickControl(`${form} [type=submit]`);
      assert.equal(submissions().length,before,'Unchecked click must not POST: '+suffix);
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');
      await assertAuthorizationValidity(scripts,false,'Submit shows required authorization message '+suffix);
      await evaluate(`document.querySelector('${form} [type=submit]').focus()`);
      await enter();
      assert.equal(submissions().length,before,'Unchecked Enter must not POST: '+suffix);
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');
      await evaluate(`document.querySelector('${form}').requestSubmit()`);
      await delay(150);
      assert.equal(submissions().length,before,'Unchecked requestSubmit must not POST: '+suffix);
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');

      // Native checkbox, associated label and independent policy link; no submit handlers.
      await evaluate(`document.querySelector('#message').focus()`);
      await tab();
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');
      await focusVisible('Foco autorización '+suffix);
      const outline=await evaluate(`(() => {const s=getComputedStyle(document.activeElement);return {style:s.outlineStyle,width:parseFloat(s.outlineWidth)};})()`);
      assert.notEqual(outline.style,'none'); assert.ok(outline.width>=3,'Visible checkbox outline: '+suffix);
      await screenshot('contact-focus-'+width+'-'+(scripts?'js':'no-js')+'.png');
      await press(' ','Space',32,' ');
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),true);
      await assertAuthorizationValidity(scripts,true,'Space clears the error immediately '+suffix,true);
      assert.equal(submissions().length,before,'Space toggles only the checkbox: '+suffix);
      await press(' ','Space',32,' ');
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),false);
      await assertAuthorizationValidity(scripts,false,'Space restores validation immediately '+suffix,true);
      await evaluate(`document.querySelector('${form}').requestSubmit()`);
      await delay(150);
      assert.equal(submissions().length,before,'Unchecked again still cannot POST: '+suffix);
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');
      await tab();
      assert.equal(await evaluate('document.activeElement.protocol'),'mailto:');
      await focusVisible('Correo junto a autorización '+suffix);
      await tab();
      assert.equal(await evaluate('document.activeElement.getAttribute("href")'),'/privacidad.html#contacto');
      await focusVisible('Política independiente '+suffix);
      await tab(true); await tab(true);
      assert.equal(await evaluate('document.activeElement.id'),'autorizacion-contacto');
      await focusVisible('Shift+Tab autorización '+suffix);
      await clickControl('label[for="autorizacion-contacto"]');
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),true,'Label checks once: '+suffix);
      await assertAuthorizationValidity(scripts,true,'Label clears the error immediately '+suffix,true);
      await clickControl('label[for="autorizacion-contacto"]');
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),false,'Label unchecks once: '+suffix);
      await assertAuthorizationValidity(scripts,false,'Label restores validation immediately '+suffix,true);

      // Follow the real local privacy link, then return to a fresh unchecked form.
      await clickControl(policy);
      await until(`location.href===${JSON.stringify(origin+'/privacidad.html#contacto')} && document.readyState==='complete'`);
      await go('/',scripts);
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),false);
      await fill();
      if(scripts) {
        await evaluate(`document.querySelector('[data-analytics=reject]').focus()`);
        await enter();
        assert.equal(await evaluate(`JSON.parse(localStorage.getItem('mjvt-privacy')).analytics`),false);
      }
      assert.equal(tags().length,0); assert.equal(collects().length,0);
      await evaluate(`document.querySelector('#message').focus()`);
      await tab(); await press(' ','Space',32,' ');
      assert.equal(await evaluate(`document.querySelector('${checkbox}').checked`),true);
      assert.equal(await evaluate(`document.querySelector('${form}').checkValidity()`),true);
      const layout=await evaluate(`(() => {
        const button=document.querySelector('${form} [type=submit]').getBoundingClientRect();
        const field=document.querySelector('#message').getBoundingClientRect();
        return {overflow:document.documentElement.scrollWidth>innerWidth,aligned:Math.abs(button.left-field.left)<1 && Math.abs(button.width-field.width)<1,
          inside:button.left>=0 && button.right<=innerWidth};
      })()`);
      assert.deepEqual(layout,{overflow:false,aligned:true,inside:true},'Contact layout '+suffix);
      await screenshot('contact-form-'+width+'-'+(scripts?'js':'no-js')+'.png');

      // Real native navigation POST; Fetch fulfills locally before any network transmission.
      await evaluate(`document.querySelector('${form} [type=submit]').focus()`);
      await enter();
      await until(`location.href===${JSON.stringify(origin+'/thanks.html')} && document.readyState==='complete'`);
      assert.equal(submissions().length,before+1,'Exactly one native intercepted POST: '+suffix);
      const submission=submissions().at(-1);
      assert.equal(submission.url,initial.formAction);
      const payload=new URLSearchParams(submission.postData);
      assert.deepEqual([...payload.keys()].sort(),['_next','_subject','autorizacion_contacto','email','message','name','subject','version_autorizacion','version_politica'].sort());
      for(const [key,value] of Object.entries(fixture)) assert.equal(payload.get(key),value);
      assert.equal(payload.get('autorizacion_contacto'),declaration);
      assert.equal(payload.get('version_autorizacion'),'contacto-v1');
      assert.equal(payload.get('version_politica'),'1');
      assert.equal(payload.get('_next'),'https://mariajosevillasante.cl/thanks.html');
      assert.equal(payload.get('_subject'),'New submission!');
      assert.equal(tags().length,0); assert.equal(collects().length,0);
      await evaluate('localStorage.clear()');
      console.log('PASS: contacto '+suffix+', mensaje '+(scripts?'personalizado exacto':'nativo sin JS')+', limpieza/revalidación inmediata con Espacio y etiqueta, teclado/foco y POST mínimo interceptado; sin envío real.');
    }
  }
  await command('Emulation.setScriptExecutionDisabled',{value:false});
  await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  await command('Network.clearBrowserCookies');
  await evaluate('localStorage.clear()');
  events.length=0;
  await go('/');
  assert.deepEqual(errors,[],'No contact browser JavaScript exceptions');
  assert.equal(tags().length,0); assert.equal(collects().length,0);
}

async function checkSwiper() {
  const selector = '#clients-2 .swiper';
  const slider = `document.querySelector('${selector}').swiper`;
  const metrics = {};
  for (const width of [1280, 390, 320]) {
    const mobile = width < 600;
    await command('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile });
    await command('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await go('/');
    await until(`${slider}?.initialized && document.querySelector('${selector} .swiper-pagination-bullet')`);
    await evaluate(`document.querySelector('#clients-2').scrollIntoView({block:'center',behavior:'instant'})`);
    await delay(900); // Existing AOS animation and image loading.
    await until(`Array.from(document.querySelectorAll('${selector} .swiper-slide img')).slice(0,2).every(i=>i.complete && i.naturalWidth>0)`);
    const current = await evaluate(`(() => {
      const s=${slider}, p=s.params;
      const images=Array.from(s.slides).map(slide=>slide.querySelector('a'));
      return { initialized:s.initialized, slides:s.slides.length, wrappers:s.el.querySelectorAll('.swiper-wrapper').length,
        loop:p.loop, speed:p.speed, perView:p.slidesPerView, spacing:p.spaceBetween,
        bullets:s.pagination.bullets.length, clickable:p.pagination.clickable, type:p.pagination.type,
        linkedImages:images.every(link=>link?.getAttribute('aria-label') && link.querySelector('img[alt]')),
        uniqueLinks:new Set(images.map(link=>link.href)).size, autoplay:!!p.autoplay?.enabled,
        overflow:document.documentElement.scrollWidth>innerWidth };
    })()`);
    assert.deepEqual(current, {
      initialized:true, slides:10, wrappers:1, loop:false, speed:600,
      perView:mobile ? 2 : 6, spacing:mobile ? 40 : 120,
      bullets:mobile ? 9 : 5, clickable:true, type:'bullets', linkedImages:true,
      uniqueLinks:10, autoplay:false, overflow:false
    });
    assert.equal(tags().length, 0); assert.equal(collects().length, 0);

    // Compare actual geometry and the site's SCSS styles across vendor versions.
    metrics[width] = await evaluate(`(() => {
      const s=${slider};
      return ['#clients-2','.swiper','.swiper-wrapper','.swiper-slide','.swiper-slide img','.swiper-pagination','.swiper-pagination-bullet','.swiper-pagination-bullet-active'].map(selector=>{
        const el=selector==='#clients-2' ? document.querySelector(selector) : s.el.matches(selector) ? s.el : s.el.querySelector(selector);
        const style=getComputedStyle(el), rect=el.getBoundingClientRect();
        return {selector, width:Math.round(rect.width*100)/100, height:Math.round(rect.height*100)/100,
          color:style.color, backgroundColor:style.backgroundColor, opacity:style.opacity, filter:style.filter,
          margin:style.margin, padding:style.padding, fontFamily:style.fontFamily, fontSize:style.fontSize,
          position:style.position, borderRadius:style.borderRadius};
      });
    })()`);
    await screenshot('swiper-' + width + '.png');

    // Real pointer/touch input, rather than invoking slideNext to simulate a swipe.
    await evaluate(`document.activeElement.blur();${slider}.slideTo(0,0);document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`);
    await delay(900);
    const gesture = await evaluate(`(() => {const r=${slider}.el.getBoundingClientRect();return {x:r.x+r.width*.85,y:r.y+Math.min(r.height/3,40),distance:r.width*.65};})()`);
    assert.ok(gesture.y>100 && gesture.y<670, 'Gesture starts inside the visible carousel: '+JSON.stringify(gesture));
    if (mobile) {
      await command('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:gesture.x,y:gesture.y}]});
      for (let i=1;i<=6;i++) {
        await command('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:gesture.x-gesture.distance*i/6,y:gesture.y}]});
        await delay(20);
      }
      await command('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    } else {
      await command('Input.dispatchMouseEvent', {type:'mouseMoved',x:gesture.x,y:gesture.y});
      await command('Input.dispatchMouseEvent', {type:'mousePressed',x:gesture.x,y:gesture.y,button:'left',clickCount:1});
      for (let i=1;i<=6;i++) {
        await command('Input.dispatchMouseEvent', {type:'mouseMoved',x:gesture.x-gesture.distance*i/6,y:gesture.y,button:'left',buttons:1});
        await delay(20);
      }
      await command('Input.dispatchMouseEvent', {type:'mouseReleased',x:gesture.x-gesture.distance,y:gesture.y,button:'left',clickCount:1});
    }
    await until(`${slider}.activeIndex>0 && !${slider}.animating`);
    await evaluate(`${slider}.slideTo(0,0);document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`);
    await delay(900);

    // Clickable pagination, endpoints and keyboard activation (no external badge navigation).
    let point = await evaluate(`(() => {const b=${slider}.pagination.bullets;const r=b[b.length-1].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await command('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', clickCount:1 });
    await command('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', clickCount:1 });
    await until(`${slider}.isEnd && !${slider}.animating`);
    await evaluate(`${slider}.slideNext(0)`);
    assert.equal(await evaluate(`${slider}.isEnd`), true);
    await evaluate(`(() => {
      const s=${slider};
      window.__swiperKeyCounts={clicks:0,changes:0};
      s.el.addEventListener('click',event=>{
        if(s.pagination.bullets.includes(event.target)) window.__swiperKeyCounts.clicks++;
      });
      s.on('slideChange',()=>window.__swiperKeyCounts.changes++);
    })()`);
    await evaluate(`${slider}.pagination.bullets[0].focus()`);
    const beforeEnter = await evaluate('scrollY');
    await enter();
    await until(`${slider}.activeIndex===0 && !${slider}.animating`);
    assert.deepEqual(await evaluate('window.__swiperKeyCounts'),{clicks:1,changes:1},'Enter activates once');
    assert.ok(Math.abs(await evaluate('scrollY')-beforeEnter)<=1,'Enter must not scroll the page');
    await focusVisible('Paginación con Enter ' + width);
    await tab(); await focusVisible('Tab paginación ' + width);
    await tab(true); await focusVisible('Shift+Tab paginación ' + width);
    await tab();
    await evaluate('window.__swiperKeyCounts={clicks:0,changes:0}');
    const beforeSpace = await evaluate('scrollY');
    await press(' ', 'Space', 32, ' ');
    await until(`${slider}.activeIndex===1 && !${slider}.animating`);
    assert.ok(Math.abs(await evaluate('scrollY')-beforeSpace)<=1,'Space on pagination must not scroll the page at '+width+'px');
    assert.deepEqual(await evaluate('window.__swiperKeyCounts'),{clicks:1,changes:1},'Space activates once');
    assert.equal(await evaluate(`document.activeElement===${slider}.pagination.bullets[1]`),true,'Space keeps focus on its control');
    await focusVisible('Paginación con Espacio ' + width);
    await tab();
    await evaluate('window.__swiperKeyCounts={clicks:0,changes:0}');
    const beforeShiftSpace=await evaluate('scrollY');
    await press(' ','Space',32,' ',8);
    await until(`${slider}.activeIndex===2 && !${slider}.animating`);
    assert.ok(Math.abs(await evaluate('scrollY')-beforeShiftSpace)<=1,'Shift+Space on pagination must not scroll');
    assert.deepEqual(await evaluate('window.__swiperKeyCounts'),{clicks:1,changes:1},'Shift+Space activates once');
    await focusVisible('Paginación con Shift+Espacio ' + width);
    await evaluate(`const bullets=${slider}.pagination.bullets;bullets[bullets.length-1].focus()`);
    await tab();
    assert.equal(await evaluate(`!!document.activeElement.closest('${selector}')`), false, 'Tab can leave the carousel');
    await tab(true);
    assert.equal(await evaluate(`document.activeElement===${slider}.pagination.bullets[${slider}.pagination.bullets.length-1]`), true);

    // A badge link is inside the same carousel, but Space must keep its normal scroll.
    await evaluate(`document.querySelector('${selector} .swiper-slide a').focus();document.querySelector('#clients-2').scrollIntoView({block:'center',behavior:'instant'})`);
    await delay(600);
    const outsideSpace=await evaluate('scrollY');
    await press(' ','Space',32,' ');
    await delay(400);
    assert.ok(await evaluate('scrollY')>outsideSpace+50,'Space on a badge link still scrolls');
    await evaluate(`const field=document.querySelector('#message');field.value='Texto';field.scrollIntoView({block:'center',behavior:'instant'});field.focus({preventScroll:true});field.setSelectionRange(5,5)`);
    await delay(600);
    await press(' ','Space',32,' ');
    assert.equal(await evaluate(`document.querySelector('#message').value`),'Texto ','Space still types into the contact form');
    assert.equal(await evaluate('document.activeElement.id'),'message','Space keeps focus in the contact form');

    console.log('PASS: Swiper ' + width + 'px, diez insignias, diseño, clic, Enter/Espacio sin scroll ni duplicados, foco/Tab/Shift+Tab, Espacio fuera del control y ' + (mobile ? 'gesto táctil emulado' : 'arrastre de ratón') + '.');
  }

  // Resize the same live instance through all configured breakpoints.
  await command('Emulation.setTouchEmulationEnabled', {enabled:false});
  for (const [width, perView, spacing] of [[480,3,60],[640,4,80],[1280,6,120],[320,2,40]]) {
    await command('Emulation.setDeviceMetricsOverride', {width,height:720,deviceScaleFactor:1,mobile:false});
    await until(`${slider}.params.slidesPerView===${perView} && ${slider}.params.spaceBetween===${spacing}`);
    assert.equal(await evaluate(`${slider}.slides.length`),10);
    assert.equal(await evaluate(`document.querySelectorAll('${selector} .swiper-wrapper').length`),1);
  }
  if (process.env.MJVT_SCREENSHOTS) {
    fs.writeFileSync(path.join(process.env.MJVT_SCREENSHOTS,'swiper-layout.json'),JSON.stringify(metrics,null,2)+'\n');
  }
  assert.deepEqual(errors, [], 'No browser JavaScript exceptions');
  assert.equal(tags().length,0); assert.equal(collects().length,0);
  console.log('PASS: resize 480/640/1280/320 sin duplicar la instancia ni cargar Analytics; sin excepciones JavaScript.');
}

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    chrome = spawn(chromePath, [
      '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile,
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-proxy-server'
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    chrome.on('error', error => {
      for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); }
      pending.clear();
    });
    chrome.stderr.on('data', () => {});
    chrome.stdio[4].on('data', chunk => {
      buffer += decoder.write(chunk);
      let end;
      while ((end = buffer.indexOf('\0')) >= 0) {
        const json = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (json) receive(JSON.parse(json)).catch(error => { if (!closing) errors.push(error.message); });
      }
    });
    const target = await command('Target.createTarget', { url: 'about:blank' }, null);
    session = (await command('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null)).sessionId;
    await command('Page.enable'); await command('Runtime.enable');
    await command('Network.enable'); await command('Network.setCacheDisabled', { cacheDisabled: true });
    await command('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await command('Emulation.setFocusEmulationEnabled', { enabled: true });
    await command('Page.bringToFront');

    if (process.argv.includes('--swiper-only')) {
      await checkSwiper();
      return;
    }
    if (process.argv.includes('--navigation-only')) {
      await go('/');await evaluate('localStorage.clear()');events.length=0;
      for(const width of [1280,390,320]) {
        await command('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false});
        for(const page of ['/','/privacidad.html','/thanks.html','/que-comer.html','/calculadora-proteinas.html','/valores-economicos.html']) {
          await go(page);await checkNavigation(width,page,width===390 && page==='/');
          await checkPrivacyFooter(width,page);
        }
        console.log('PASS: submenú con Enter/Espacio/Tab/Shift+Tab/Escape, estados y foco; contraste/footer en seis páginas a '+width+'px.');
      }
      await checkNavigationWithoutScripts();
      assert.deepEqual(errors,[],'No navigation JavaScript exceptions');
      assert.equal(tags().length,0);assert.equal(collects().length,0);
      return;
    }
    if (process.argv.includes('--policy-only')) {
      await checkPolicyDesign();
      return;
    }
    await checkContact();
    if (process.argv.includes('--contact-only')) return;
    await checkPolicyDesign();

    for (const width of [1280, 390, 320]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile: false });
      await go('/');
      await evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
      assert.equal(tags().length, 0); assert.equal(collects().length, 0);
      assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false);
      const controls = await evaluate(`(() => {
        const p=document.querySelector('.privacy-notice');
        const a=p.querySelector('[data-analytics=accept]'), b=p.querySelector('[data-analytics=reject]');
        return { position:getComputedStyle(p).position, widthA:a.offsetWidth, widthB:b.offsetWidth,
          heightA:a.offsetHeight, heightB:b.offsetHeight };
      })()`);
      assert.equal(controls.position, 'static');
      assert.equal(controls.widthA, controls.widthB); assert.equal(controls.heightA, controls.heightB);
      await screenshot('notice-' + width + '.png');
      await evaluate(`document.querySelector('#message').value='Borrador de prueba';document.querySelector('#name').scrollIntoView({block:'center',behavior:'instant'});document.querySelector('#name').focus({preventScroll:true})`);
      await delay(900);
      // Name -> email -> subject -> message -> authorization -> notice links -> submit, and back.
      for (let i=0; i<7; i++) { await tab(); await focusVisible('Tab formulario ' + width); }
      await screenshot('form-' + width + '.png');
      for (let i=0; i<7; i++) { await tab(true); await focusVisible('Shift+Tab formulario ' + width); }
      assert.equal(await evaluate(`document.querySelector('#message').value`), 'Borrador de prueba');
      assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`), false);
      console.log('PASS: formulario accesible con aviso abierto, Tab/Shift+Tab y sin superposición a ' + width + 'px.');

      // Content pages must share styles, geometry and native navigation behavior.
      let originalFrame;
      for (const page of ['/', '/privacidad.html', '/thanks.html']) {
        await go(page);
        await evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
        await delay(550);
        assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false);
        const frame=await frameStyles();
        if (!originalFrame) originalFrame=frame;
        else assert.deepEqual(frame, originalFrame, 'Shared header/navbar/footer at ' + width);
        assert.equal(await evaluate(`Array.from(document.styleSheets).filter(sheet=>sheet.href && /\\/assets\\/css\\/main\\.min\\.css/.test(sheet.href)).length`), 1);
        assert.equal(await evaluate(`!!Array.from(document.styleSheets).find(sheet=>sheet.href && /privacy\\.css/.test(sheet.href))`), false);
        const label=(page==='/' ? 'index' : page==='/privacidad.html' ? 'privacidad' : 'thanks')+'-'+width;
        await screenshot(label+'-header.png');
        await checkNavigation(width,page,width===390 && page==='/');
        await evaluate(`document.querySelector('[data-privacy-settings]').scrollIntoView({block:'center',behavior:'instant'})`);
        await checkPrivacyFooter(width,page);
        await screenshot(label+'-footer.png');
        if(page==='/thanks.html') {
          const confirmation=await evaluate(`(() => {
            const main=document.querySelector('main');
            const content=[...main.children].filter(el=>!el.classList.contains('privacy-notice'));
            return {heading:content.some(el=>el.matches('h1') || el.querySelector('h1')),
              inertControls:content.flatMap(el=>[...el.querySelectorAll('button,input,[role="button"],.btn,[class*="btn-"]')]).length,
              policy:!!document.querySelector('footer a[href="/privacidad.html"]'),
              preloader:!!document.querySelector('#preloader'),overflow:document.documentElement.scrollWidth>innerWidth};
          })()`);
          assert.deepEqual(confirmation,{heading:true,inertControls:0,policy:true,preloader:false,overflow:false},'Thanks confirmation '+width);
          assert.equal(tags().length,0); assert.equal(collects().length,0);
          // The initial undecided notice cannot be dismissed. Make a real rejection first.
          await evaluate(`document.querySelector('[data-analytics=reject]').focus()`); await enter();
          assert.equal(await evaluate(`JSON.parse(localStorage.getItem('mjvt-privacy')).analytics`),false);
          assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`),true);
          assert.equal(tags().length,0); assert.equal(collects().length,0);
          await evaluate(`document.querySelector('[data-privacy-settings]').focus()`); await enter();
          assert.equal(await evaluate('document.activeElement.id'),'privacy-title');
          await focusVisible('Thanks preferences '+width);
          await press('Escape','Escape',27);
          assert.equal(await evaluate(`document.activeElement.hasAttribute('data-privacy-settings')`),true);
          await focusVisible('Thanks return footer '+width);
          await evaluate(`document.querySelector('main h1').scrollIntoView({block:'center',behavior:'instant'})`);
          await delay(450);
          await screenshot(label+'-confirmation.png');
          assert.equal(tags().length,0); assert.equal(collects().length,0);
          // The next viewport starts again with no choice, matching the initial-notice checks.
          await evaluate('localStorage.clear()');
        }
      }
      // The mini solutions use the same footer and must retain its pointer and keyboard states too.
      for(const page of ['/que-comer.html','/calculadora-proteinas.html','/valores-economicos.html']) {
        await go(page);
        assert.equal(tags().length,0); assert.equal(collects().length,0);
        await checkNavigation(width,page);
        await checkPrivacyFooter(width,page);
      }
      console.log('PASS: header/navbar/footer iguales en index, privacidad y thanks a '+width+'px; navegación por teclado, confirmación sin controles inertes y preferencias funcionales.');
      console.log('PASS: teclado/estados del submenú y footer completo con contraste normal/hover >=4.5, sin subrayado y foco visible en las seis páginas a '+width+'px.');
    }

    await checkNavigationWithoutScripts();

    // Return to a fresh open notice after testing the thanks preference close button.
    await go('/');
    // The first choice can be made entirely with the keyboard.
    await evaluate(`document.querySelector('[data-analytics=reject]').focus()`);
    await enter();
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('mjvt-privacy')).analytics`), false);
    const pages = ['/', '/que-comer.html', '/calculadora-proteinas.html', '/valores-economicos.html', '/thanks.html', '/privacidad.html'];
    for (const page of pages) {
      await go(page);
      assert.equal(tags().length, 0); assert.equal(collects().length, 0);
      await evaluate(`document.querySelector('[data-privacy-settings]').focus()`);
      // Check undecorated footer before interacting with it, rather than its hover/focus styles.
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.privacy-links a')).textDecorationLine`), 'none');
      await enter();
      assert.equal(await evaluate(`document.activeElement.id`), 'privacy-title');
      await focusVisible('Título preferencias ' + page);
      await tab(); await focusVisible('Enlace política ' + page);
      await tab(); await focusVisible('Aceptar ' + page);
      await tab(); await focusVisible('Rechazar ' + page);
      await tab(true); await focusVisible('Regreso a aceptar ' + page);
      await press('Escape', 'Escape', 27);
      assert.equal(await evaluate(`document.activeElement.hasAttribute('data-privacy-settings')`), true);
      await focusVisible('Regreso al footer ' + page);
    }
    await screenshot('footer-320.png');
    console.log('PASS: footer original, preferencias y rechazo persistido en las seis páginas; Enter, Escape y foco visible.');

    // Expired acceptance/rejection and old versions are removed before any SDK request.
    for (const value of [
      { version:1, analytics:true, savedAt:Date.now()-180*86400000, expiresAt:Date.now()-1 },
      { version:1, analytics:false, savedAt:Date.now()-180*86400000, expiresAt:Date.now()-1 },
      { version:0, analytics:true, savedAt:Date.now(), expiresAt:Date.now()+86400000 }
    ]) {
      await evaluate(`localStorage.setItem('mjvt-privacy', ${JSON.stringify(JSON.stringify(value))})`);
      await go('/');
      assert.equal(await evaluate(`localStorage.getItem('mjvt-privacy')`), null);
      assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`), false);
      assert.equal(tags().length, 0);
    }
    console.log('PASS: preferencias vencidas/versionadas eliminadas y GA bloqueado al volver.');

    // A quota failure must remain visible without obstructing the page.
    await evaluate(`Storage.prototype.setItem = function(){throw new DOMException('blocked','QuotaExceededError')};document.querySelector('[data-analytics=reject]').focus()`);
    await enter();
    assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`), false);
    assert.equal(await evaluate(`document.activeElement.classList.contains('privacy-storage-error')`), true);
    assert.equal(await evaluate(`(() => {const e=document.querySelector('.privacy-storage-error');const r=e.getBoundingClientRect();return !e.hidden && e.getAttribute('role')==='status' && r.width>100 && r.height>30 && e.textContent.includes('repetirla en otra');})()`), true);
    await focusVisible('Error de almacenamiento');
    await screenshot('storage-error-320.png');
    await tab(); await focusVisible('Continuar tras el error');
    assert.equal(collects().length, 0);
    console.log('PASS: error de almacenamiento visible, anunciado y enfocable; se puede continuar con Tab.');

    // Mock provider checks lifecycle without sending requests to Google.
    await go('/'); // Restores the native Storage methods in the new document.
    await evaluate(`document.querySelector('[data-analytics=accept]').focus()`); await enter();
    await until(`window.__gaMock && document.cookie.includes('_ga=')`);
    const firstTags=tags().length, firstCollects=collects().length;
    assert.equal(firstTags, 1); assert.equal(firstCollects, 1);
    await evaluate(`document.querySelector('[data-privacy-settings]').focus()`); await enter();
    await evaluate(`document.querySelector('[data-analytics=accept]').focus()`); await enter();
    assert.equal(tags().length, firstTags); assert.equal(collects().length, firstCollects);
    await evaluate(`document.querySelector('#message').value='Conservar este borrador';document.querySelector('[data-privacy-settings]').focus()`); await enter();
    await evaluate(`document.querySelector('[data-analytics=reject]').focus()`); await enter();
    await evaluate('window.__fakeMeasure()'); await delay(150);
    assert.equal(collects().length, firstCollects);
    assert.equal(await evaluate(`document.cookie.includes('_ga=')`), false);
    assert.equal(await evaluate(`document.querySelector('#message').value`), 'Conservar este borrador');

    // Expiry during editing must not steal focus or leave the stored acceptance behind.
    await evaluate(`const now=Date.now();localStorage.setItem('mjvt-privacy',JSON.stringify({version:1,analytics:true,savedAt:now,expiresAt:now+180*86400000}))`);
    await go('/'); await until(`window.__gaMock`);
    await evaluate(`document.querySelector('#message').value='Texto en edición';document.querySelector('#message').focus();const original=Date.now;Date.now=()=>original()+181*86400000;window.dispatchEvent(new Event('focus'))`);
    assert.equal(await evaluate(`localStorage.getItem('mjvt-privacy')`), null);
    assert.equal(await evaluate(`document.activeElement.id`), 'message');
    assert.equal(await evaluate(`window['ga-disable-G-W0ETPFC8LH']`), true);
    assert.equal(await evaluate(`document.querySelector('.privacy-notice').hidden`), false);
    console.log('PASS: activación única, retirada, cookies y borradores; vencimiento sin robar el foco.');

    // Smoke checks of the unchanged mini tools with consent rejected.
    await go('/');
    await evaluate(`document.querySelector('[data-analytics=reject]').click()`);
    await go('/calculadora-proteinas.html');
    assert.equal(await evaluate(`(() => {const e=document.querySelector('#peso');e.value='60';e.dispatchEvent(new Event('input',{bubbles:true}));return document.querySelector('#proteinasObjetivo').value;})()`), '78.00');
    await go('/que-comer.html'); assert.ok(await evaluate(`document.querySelector('#recetas').textContent.length>100`));
    await go('/valores-economicos.html');
    await evaluate(`const e=document.querySelector('#cantidadUF');e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}))`);
    await until(`document.querySelector('#valorCLP').textContent.includes('80.000')`);
    console.log('PASS: mini soluciones sin cambios (API económica simulada).');

    if (process.argv.includes('--real-ga')) {
      await evaluate(`localStorage.clear()`);
      realGa = true;
      const tagCount=tags().length, collectCount=collects().length;
      await go('/'); assert.equal(tags().length, tagCount);
      await evaluate(`document.querySelector('[data-analytics=accept]').focus()`); await enter();
      await until(`document.cookie.includes('_ga=') && !window.__gaMock`, 12000);
      await delay(800);
      const payload=collects().slice(collectCount).map(item=>item.url+'&'+item.postData).join('\n');
      assert.match(payload, /tid=G-W0ETPFC8LH/);
      assert.equal((payload.match(/en=page_view(?:&|\n|$)/g)||[]).length, 1);
      const cookies=(await command('Network.getCookies',{urls:[origin]})).cookies.filter(cookie=>/^_ga(?:_|$)/.test(cookie.name));
      assert.ok(cookies.length>=2);
      assert.ok(cookies.every(cookie=>Math.abs(cookie.expires-Date.now()/1000-180*86400)<90));
      const beforeWithdrawal=collects().length;
      await evaluate(`document.querySelector('[data-privacy-settings]').focus()`); await enter();
      await evaluate(`document.querySelector('[data-analytics=reject]').focus()`); await enter();
      await evaluate(`window.dispatchEvent(new Event('pagehide'));document.dispatchEvent(new Event('visibilitychange'))`);
      await delay(500);
      assert.equal(collects().length,beforeWithdrawal);
      assert.equal(await evaluate(`document.cookie.includes('_ga=')`),false);
      await go('/thanks.html');
      assert.equal(collects().length,beforeWithdrawal);
      assert.equal(tags().length,tagCount+1);
      console.log('PASS: SDK real de Google, un page_view y cookies de 180 días; mediciones interceptadas antes de la red, retirada y nueva navegación sin envíos.');
    }
    assert.deepEqual(errors, [], 'No browser JavaScript exceptions');
    console.log('PASS: sin excepciones JavaScript ni envíos reales de formulario; los POST de prueba se interceptaron localmente.');
  } catch (error) {
    try { await screenshot('failure.png'); } catch {}
    throw error;
  } finally {
    if (chrome) {
      closing = true;
      try { await Promise.race([command('Browser.close', {}, null), delay(1500)]); } catch {}
      chrome.kill();
      if (chrome.exitCode === null) {
        await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
      }
      for (const item of pending.values()) clearTimeout(item.timer);
      chrome.stdio[3].destroy(); chrome.stdio[4].destroy(); chrome.stderr.destroy();
    }
    server.closeAllConnections(); server.close();
    try {
      fs.rmSync(profile, { recursive:true, force:true, maxRetries:10, retryDelay:100 });
    } catch {
      console.warn('No se pudo retirar el perfil temporal: ' + profile);
    }
  }
})().catch(error => { console.error(error.stack); process.exitCode=1; });

