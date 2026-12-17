const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const {inflateSync}=require('node:zlib');
const pricingConfig = require('../pricing-config.js');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

class FakeClassList {
  constructor() { this.values = new Set(); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    enabled ? this.values.add(name) : this.values.delete(name);
    return enabled;
  }
  add(name) { this.values.add(name); }
  remove(name) { this.values.delete(name); }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  constructor() {
    this.listeners = {};
    this.dataset = {};
    this.attributes = {};
    this.classList = new FakeClassList();
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.value = '';
    this.files = [];
    this.options = [];
    this.customValidity = '';
    this.open = false;
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  dispatch(type, properties = {}) {
    const event = {type, target:this, currentTarget:this, preventDefault(){this.defaultPrevented=true;}, ...properties};
    for (const callback of this.listeners[type] || []) callback(event);
    return event;
  }
  click() { return this.dispatch('click'); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setCustomValidity(value) { this.customValidity = value; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  replaceChildren(...children) { this.options = children; }
  contains(element) { return element === this || (this.children || []).includes(element); }
  querySelector(selector) { return this.queryMap?.[selector] || null; }
  querySelectorAll(selector) { return this.queryAllMap?.[selector] || []; }
}

class FakeContext {
  constructor() { this.calls = []; this.font = '16px Arial'; this.globalAlpha = 1; }
  measureText(text) {
    const size = Number.parseFloat(this.font.match(/(\d+(?:\.\d+)?)px/)?.[1] || 16);
    const count = [...String(text)].length;
    return {width: count * size * 0.55};
  }
  fillText(text, x, y, maxWidth) { this.calls.push({op:'fillText',text:String(text),x,y,maxWidth,font:this.font,fillStyle:this.fillStyle}); }
  clearRect(...args) { this.calls.push({op:'clearRect',args}); }
  fillRect(...args) { this.calls.push({op:'fillRect',args}); }
  strokeRect(...args) { this.calls.push({op:'strokeRect',args}); }
  beginPath() { this.calls.push({op:'beginPath'}); }
  arc(...args) { this.calls.push({op:'arc',args}); }
  stroke() { this.calls.push({op:'stroke'}); }
  setTransform(...args) { this.calls.push({op:'setTransform',args}); }
  save() { this.calls.push({op:'save'}); }
  restore() { this.calls.push({op:'restore'}); }
  clip() { this.calls.push({op:'clip'}); }
  drawImage(image, ...args) { this.calls.push({op:'drawImage',image,args}); }
  getImageData(x,y,width,height) { return {data:new Uint8ClampedArray(width*height*4)}; }
}

class FakeCanvas extends FakeElement {
  constructor() {
    super();
    this.width = 300;
    this.height = 150;
    this.context = new FakeContext();
    this.dataUrl = 'data:image/png;base64,preview';
  }
  getContext() { return this.context; }
  toDataURL(type) { this.exportType = type; return this.dataUrl; }
}

function createHarness(hostname='localhost') {
  const canvases = [];
  const downloadLinks = [];
  const fakeTimers = [];
  const objectUrlFiles = new Map();
  const createdObjectUrls = [];
  const revokedObjectUrls = [];
  const pendingImages = [];
  const fonts = {ready:Promise.resolve(),requests:[],load:async descriptor=>{fonts.requests.push(descriptor);return [];}};
  let fileToken = 0;
  const canvas = new FakeCanvas();
  canvas.width = 1200;
  canvas.height = 1600;
  canvases.push(canvas);

  const recipient = new FakeElement();
  const sender = new FakeElement();
  const message = new FakeElement();
  const photo = new FakeElement();
  const format = new FakeElement();
  const submitButton = new FakeElement();
  const form = new FakeElement();
  form.elements = {recipient, sender, message, photo, format};
  form.queryMap = {'[type="submit"]':submitButton};
  form.reset = () => {
    recipient.value='';sender.value='';message.value='';photo.value='';photo.files=[];format.value='';
    for (const field of [recipient,sender,message]) field.customValidity='';
  };
  form.reportValidity = () => {
    for (const field of [recipient,sender,message,format]) {
      if (field.customValidity || (field.required && !String(field.value).trim())) return false;
    }
    return true;
  };

  const grid = new FakeElement();
  let productButtons=[];
  Object.defineProperty(grid,'innerHTML',{get(){return this.html||'';},set(value){
    this.html=value;
    productButtons=[...value.matchAll(/data-id="([^"]+)"/g)].map(match=>{const button=new FakeElement();button.dataset.id=match[1];return button;});
  }});
  grid.querySelectorAll = selector => selector === '[data-id]' ? productButtons : [];
  const dialog = new FakeElement();
  dialog.showModal = () => {dialog.open=true;};
  dialog.close = () => {dialog.open=false;};
  const nav = new FakeElement();
  const status = new FakeElement();
  const fallback = new FakeElement();
  const fallbackText = new FakeElement();
  const copyStatus = new FakeElement();
  const photoField = new FakeElement();
  const photoHelp = new FakeElement();
  const removePhoto = new FakeElement();
  const dialogTitle = new FakeElement();
  const description = new FakeElement();
  const formatNote = new FakeElement();
  const currentPrice = new FakeElement();
  const marketSelect = new FakeElement();
  marketSelect.value='IN';
  const previewDownload = new FakeElement();
  const closeButton = new FakeElement();
  const menuButton = new FakeElement();
  const copyButton = new FakeElement();
  const year = new FakeElement();
  const filters = ['All','Birthday','Anniversary','Christmas','New Year'].map(value => {
    const item=new FakeElement();item.dataset.filter=value;return item;
  });
  const occasionLinks = ['Birthday','Anniversary','Christmas','New Year'].map(value => {
    const item=new FakeElement();item.dataset.filterLink=value;return item;
  });
  const navLinks = ['#shop','#how','#faq','#contact'].map(href => {
    const item=new FakeElement();item.href=href;return item;
  });
  nav.children=navLinks;
  const counters = Object.fromEntries(['recipient','sender','message'].map(name => [name,new FakeElement()]));
  const selectors = {
    '#product-grid':grid,'#product-dialog':dialog,'#personalise-form':form,'#card-preview':canvas,
    '#dialog-title':dialogTitle,'#design-description':description,'#photo-field':photoField,
    '#format-note':formatNote,'#current-price':currentPrice,'#market-select':marketSelect,'#form-status':status,'#order-fallback':fallback,
    '#order-fallback-text':fallbackText,'#copy-status':copyStatus,'#remove-photo':removePhoto,
    '#photo-input':photo,'#format-select':format,'#preview-download':previewDownload,
    '.dialog-close':closeButton,'.menu-toggle':menuButton,'.nav-links':nav,'#copy-order-details':copyButton,'#year':year
  };
  const documentListeners = {};
  const document = {
    fonts,
    querySelector(selector) {
      const counterMatch=selector.match(/^\[data-count-for="(recipient|sender|message)"\]$/);
      return counterMatch ? counters[counterMatch[1]] : selectors[selector] || null;
    },
    querySelectorAll(selector) {
      if(selector==='.filter')return filters;
      if(selector==='[data-filter-link]')return occasionLinks;
      if(selector==='.nav-links a')return navLinks;
      return [];
    },
    addEventListener(type,callback) {(documentListeners[type] ||= []).push(callback);},
    createElement(tag) {
      if(tag==='canvas'){const output=new FakeCanvas();canvases.push(output);return output;}
      if(tag==='option')return new FakeElement();
      const link=new FakeElement();link.click=()=>downloadLinks.push(link);return link;
    },
    _listeners:documentListeners
  };
  const location = {href:'',hostname};
  const window = {location,isSecureContext:true,devicePixelRatio:2,HOMOFY_PRICING:pricingConfig};
  class FakeFormData { constructor(){} get(name){return form.elements[name]?.value ?? null;} }
  class FakeImage {
    set src(value) {
      this.source=value;
      const file=objectUrlFiles.get(value);
      this.file=file;
      if(file?.deferLoad){pendingImages.push(this);return;}
      if(file?.corrupt){this.onerror?.();return;}
      this.naturalWidth=file?.width ?? 600;this.naturalHeight=file?.height ?? 400;this.onload?.();
    }
  }
  const fakeURL={
    createObjectURL(file){if(file.createError)throw new Error('object URL failed');const url=`blob:homofy-photo-${++fileToken}`;objectUrlFiles.set(url,file);createdObjectUrls.push(url);return url;},
    revokeObjectURL(url){revokedObjectUrls.push(url);objectUrlFiles.delete(url);}
  };
  const crypto={getRandomValues(bytes){bytes.fill(++fileToken);return bytes;}};
  const navigator={clipboard:{writeText:async text=>{navigator.copiedText=text;}}};
  vm.runInNewContext(appSource,{document,window,FormData:FakeFormData,Image:FakeImage,URL:fakeURL,
    Uint8Array,Date,Math,Intl,crypto,navigator,setTimeout:callback=>{fakeTimers.push(callback);return fakeTimers.length;}});
  return {document,window,location,grid,dialog,form,canvas,canvases,downloadLinks,fakeTimers,filters,occasionLinks,
    nav,navLinks,menuButton,closeButton,previewDownload,photoField,photo,removePhoto,status,fallback,fallbackText,fonts,createdObjectUrls,revokedObjectUrls,pendingImages,dialogTitle,currentPrice,marketSelect,
    copyButton,copyStatus,format,recipient,sender,message,submitButton,description,formatNote,counters,navigator,
    flushTimers(){while(fakeTimers.length)fakeTimers.shift()();},
    async openDesign(id){filters[0].click();grid.querySelectorAll('[data-id]').find(button=>button.dataset.id===id).click();await new Promise(resolve=>setImmediate(resolve));},
    finishImage(id){const image=[...pendingImages].reverse().find(item=>item.file.id===id);assert.ok(image,`pending image ${id} exists`);image.naturalWidth=image.file.width;image.naturalHeight=image.file.height;image.onload?.();return image;}};
}

const harness=createHarness();
const designs=[...harness.grid.innerHTML.matchAll(/data-id="([^"]+)"/g)].map(match=>match[1]);
const designSymbols={'birthday-bloom':'✿','birthday-cake':'✹','birthday-sunshine':'☼','anniversary-you':'♡','anniversary-forever':'❧','christmas-greetings':'✳','christmas-home':'✧','new-year-spark':'✦','new-year-golden':'✷'};
const designFooters={'birthday-bloom':'WITH LOVE','birthday-cake':'HAPPY BIRTHDAY','birthday-sunshine':'HAPPY BIRTHDAY','anniversary-you':'HAPPY ANNIVERSARY','anniversary-forever':'ALWAYS','christmas-greetings':'MERRY & BRIGHT','christmas-home':'MERRY CHRISTMAS','new-year-spark':'HAPPY NEW YEAR','new-year-golden':'WITH LOVE'};

async function inspectPdf(blob){
  const bytes=Buffer.from(await blob.arrayBuffer());
  const source=bytes.toString('latin1');
  assert.ok(source.startsWith('%PDF-1.4'),'valid PDF header');
  const startxref=Number(source.match(/startxref\s+(\d+)\s+%%EOF/)?.[1]);
  assert.ok(Number.isInteger(startxref)&&source.slice(startxref,startxref+5)==='xref\n','xref offset points to actual cross-reference table');
  const xrefLines=source.slice(startxref).split('\n');
  const [,objectCountText]=xrefLines[1].split(' ');
  const objectCount=Number(objectCountText);
  const offsets=[];
  for(let index=0;index<objectCount;index++){
    const match=xrefLines[2+index].match(/^(\d{10}) \d{5} [nf] /);
    if(index===0){offsets.push(0);continue;}
    assert.ok(match,`xref entry ${index} is valid`);
    const objectOffset=Number(match[1]);
    assert.ok(source.startsWith(`${index} 0 obj\n`,objectOffset),`xref entry ${index} resolves to its PDF object`);
    offsets.push(objectOffset);
  }
  const pageObject=source.slice(offsets[3],offsets[4]);
  const mediaBox=pageObject.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(mediaBox,'page object contains a MediaBox');
  const imageObject=source.slice(offsets[4],offsets[5]);
  const imageSize=imageObject.match(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)/);
  assert.ok(imageSize,'page embeds its image XObject');
  const length=Number(imageObject.match(/\/Length (\d+)/)?.[1]);
  const relativeStreamStart=imageObject.indexOf('stream\n')+'stream\n'.length;
  const compressed=bytes.subarray(offsets[4]+relativeStreamStart,offsets[4]+relativeStreamStart+length);
  const rgb=inflateSync(compressed);
  assert.equal(rgb.length,2400*3200*3,'embedded lossless RGB image has native HD dimensions');
  return {width:Number(mediaBox[1]),height:Number(mediaBox[2]),imageWidth:Number(imageSize[1]),imageHeight:Number(imageSize[2]),rgb,source};
}

test('all nine catalog cards personalize and export watermarked PNG previews while checkout stays locked',async()=>{
  assert.equal(designs.length,9);
  for(const id of designs){
    const card=harness.grid.querySelectorAll('[data-id]').find(button=>button.dataset.id===id);
    assert.ok(card,`${id} has a personalization button`);
    card.click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(harness.dialog.open,true,`${id} opens the dialog`);
    assert.equal(harness.canvas.width,2400,`${id} canvas backing width uses DPR`);
    assert.equal(harness.canvas.height,3200,`${id} canvas backing height uses DPR`);
    const designTitle=harness.description.textContent;
    assert.ok(designTitle.length>0,`${id} has design details`);
    assert.match(harness.formatNote.textContent,/HD PNG.*6 × 8 inches.*A4 Print-at-home PDF/,`${id} shows the three planned formats`);
    assert.match(harness.currentPrice.textContent,/₹79.*₹99/,`${id} displays the tentative India price`);
    assert.equal(harness.photoField.hidden,false,`${id} offers optional photo upload`);

    const emptyPreview=harness.canvas.context.calls.filter(call=>call.op==='fillText').map(call=>call.text).join(' ');
    assert.ok(emptyPreview.includes('your favourite person'),`${id} has a sensible empty-recipient placeholder`);
    assert.ok(emptyPreview.includes('With love, your name'),`${id} has a sensible empty-sender placeholder`);
    assert.ok(emptyPreview.includes('Add a little note from the heart'),`${id} has a sensible empty-message placeholder`);
    harness.recipient.value='Zoë 李';
    harness.sender.value='Anaïs';
    harness.message.value='Hello, 世界! — café';
    harness.form.dispatch('input');
    if(['anniversary-you','christmas-home'].includes(id)){
      harness.photo.files=[{type:'image/jpeg',size:2048,width:640,height:480}];
      harness.photo.dispatch('change');
      assert.ok(harness.canvas.context.calls.some(call=>call.op==='drawImage'&&call.image.naturalWidth===640),`${id} photo appears in the live card preview`);
    }
    const previewCalls=harness.canvas.context.calls.filter(call=>call.op==='fillText').map(call=>call.text);
    assert.ok(previewCalls.includes('Zoë 李'),`${id} live preview includes the recipient`);
    assert.ok(previewCalls.includes('With love, Anaïs'),`${id} live preview includes the sender`);
    assert.ok(previewCalls.includes('Hello, 世界! — café'),`${id} live preview includes the message`);
    assert.ok(harness.canvas.context.calls.some(call=>call.op==='setTransform'&&call.args[0]===2),`${id} drawing coordinates scale to the backing resolution`);
    const textCalls=harness.canvas.context.calls.filter(call=>call.op==='fillText');
    for(const personalized of ['Zoë 李','With love, Anaïs','Hello, 世界! — café']){
      assert.match(textCalls.find(call=>call.text===personalized)?.font||'',/\b(?:600|700)\b/,`${id} ${personalized} uses readable semibold or bold type`);
    }
    assert.match(textCalls.find(call=>call.text==='Hello, 世界! — café')?.font||'',/DM Sans/,`${id} message uses the loaded sans face`);
    assert.ok(harness.fonts.requests.some(font=>font.includes('Playfair Display'))&&harness.fonts.requests.some(font=>font.includes('DM Sans')),`${id} waits for the intended web fonts`);
    assert.ok(textCalls.some(call=>call.y>=890&&call.y<=1040&&/italic\s+600/.test(call.font)),`${id} headline uses semibold type`);
    const previewFontSize=call=>Number.parseInt(call?.font.match(/(\d+)px/)?.[1]||'0',10);
    assert.ok(previewFontSize(textCalls.find(call=>call.text==='Zoë 李'))>=112,`${id} recipient text is enlarged`);
    assert.ok(previewFontSize(textCalls.find(call=>call.text==='With love, Anaïs'))>=68,`${id} signature is enlarged`);
    assert.ok(previewFontSize(textCalls.find(call=>call.text==='Hello, 世界! — café'))>=72,`${id} message is enlarged`);
    const kickerCall=textCalls.filter(call=>call.y===620).at(-1);
    assert.ok(previewFontSize(kickerCall)>=64&&/\b700\b/.test(kickerCall.font),`${id} kicker is large and bold`);
    const sourceWatermark=harness.canvas.context.calls.filter(call=>call.op==='fillText'&&call.text.includes('PREVIEW ONLY')).at(-1);
    const footerCall=harness.canvas.context.calls.filter(call=>call.op==='fillText'&&call.text===designFooters[id]).at(-1);
    assert.ok(sourceWatermark&&footerCall&&sourceWatermark.y>1510&&sourceWatermark.y>footerCall.y,`${id} preview watermark sits below artwork and card footer`);
    assert.ok(previewFontSize(footerCall)>=64&&/\b700\b/.test(footerCall.font),`${id} footer caption is large and bold`);
    assert.ok(previewFontSize(sourceWatermark)>=42,`${id} preview watermark is enlarged`);

    harness.previewDownload.click();
    await new Promise(resolve=>setImmediate(resolve));
    const output=harness.canvases.at(-1);
    assert.equal(output.width,1200,`${id} preview download width`);
    assert.equal(output.height,1600,`${id} preview download height`);
    assert.equal(output.exportType,'image/png',`${id} preview download format`);
    assert.ok(output.context.calls.some(call=>call.op==='fillText'&&call.text.includes('PREVIEW ONLY')),`${id} download watermark`);
    assert.ok(output.context.calls.some(call=>call.op==='fillRect'&&call.args[1]===1548&&call.args[3]===52),`${id} download uses a reduced-height disclaimer band`);
    const copiedArtwork=output.context.calls.find(call=>call.op==='drawImage'&&call.image===harness.canvas);
    assert.deepEqual(copiedArtwork?.args,[0,0,2400,3020,0,0,1200,1510],`${id} copies the live artwork at its original position without its live-only bottom mark`);
    const titleMark=output.context.calls.find(call=>call.op==='fillText'&&call.text==='HOMOFY CARDS · PREVIEW ONLY');
    const disclaimer=output.context.calls.find(call=>call.op==='fillText'&&call.text==='NOT FINAL ARTWORK');
    assert.match(titleMark?.font||'',/600 22px.*DM Sans/,`${id} preview mark uses readable semibold DM Sans`);
    assert.match(disclaimer?.font||'',/500 14px.*DM Sans/,`${id} disclaimer is smaller and lighter`);
    assert.equal(titleMark?.fillStyle,'#6A1426',`${id} preview mark has strong burgundy contrast`);
    assert.equal(disclaimer?.fillStyle,'#55484A',`${id} disclaimer has strong ink contrast`);
    assert.notEqual(titleMark?.y,disclaimer?.y,`${id} disclaimer lines do not overlap`);
    assert.ok(!output.context.calls.some(call=>call.op==='fillText'&&call.text=== 'HOMOFY CARDS · PREVIEW ONLY · NOT FINAL ARTWORK'),`${id} does not copy the larger live-preview watermark into the export`);
    assert.equal(harness.downloadLinks.at(-1).download,`homofy-card-preview-${id}.png`);

    assert.match(harness.currentPrice.textContent,/₹79.*₹99/,`${id} order summary includes price`);
    assert.match(html,/Secure checkout unavailable/);
    assert.match(html,/disabled aria-disabled="true"/);
    assert.match(html,/three formats: HD PNG \(2400 × 3200 px\), 6 × 8 inch PDF, and A4 PDF/);
    assert.equal(harness.location.href,'',`${id} does not launch a purchase email`);

    harness.closeButton.click();
    assert.equal(harness.dialog.open,false,`${id} closes by close button`);
  }
});

test('category filters and occasion links show the matching design counts',()=>{
  const expected={All:9,Birthday:3,Anniversary:2,Christmas:2,'New Year':2};
  for(const filter of harness.filters){
    filter.click();
    const count=(harness.grid.innerHTML.match(/class="product"/g)||[]).length;
    assert.equal(count,expected[filter.dataset.filter],`${filter.dataset.filter} filter count`);
  }
  for(const link of harness.occasionLinks){
    link.click();
    const count=(harness.grid.innerHTML.match(/class="product"/g)||[]).length;
    assert.equal(count,expected[link.dataset.filterLink],`${link.dataset.filterLink} occasion link count`);
  }
});

test('long names, sender names, unbroken words, messages, newlines and international text remain within their fields',async()=>{
  await harness.openDesign('birthday-bloom');
  harness.recipient.value='W'.repeat(37);
  harness.sender.value='W'.repeat(37);
  harness.message.value=`${'W'.repeat(70)}\n${'界'.repeat(70)}`;
  harness.form.dispatch('input');
  assert.equal(harness.counters.recipient.textContent,'37');
  assert.equal(harness.counters.sender.textContent,'37');
  assert.ok(harness.counters.message.textContent==='141' || harness.counters.message.textContent==='140');
  assert.match(harness.status.textContent,/Recipient name must be 36 characters or fewer/);
  assert.ok(!harness.form.reportValidity(),'over-limit content is rejected with an explicit message');
  const rendered=harness.canvas.context.calls.filter(call=>call.op==='fillText');
  const renderedText=rendered.map(call=>call.text).join(' ');
  assert.ok(renderedText.includes('Shorten your message to 140 characters'),'over-limit message gets a visible preview instruction');
  assert.ok(renderedText.includes('Shorten the name to 36 characters'),'over-limit recipient gets a visible preview instruction');
  assert.ok(renderedText.includes('Shorten your name to 36 characters'),'over-limit sender gets a visible preview instruction');

  harness.recipient.value='W'.repeat(36);
  harness.sender.value='W'.repeat(36);
  harness.message.value='W'.repeat(140);
  harness.form.dispatch('input');
  assert.equal(harness.counters.message.textContent,'140');
  assert.ok(harness.form.reportValidity(),'at-limit text is accepted');
  harness.message.value='A thoughtful first line\nand a second line';
  harness.form.dispatch('input');
  const twoLinePreview=harness.canvas.context.calls.filter(call=>call.op==='fillText');
  assert.ok(twoLinePreview.some(call=>call.text==='A thoughtful first line')&&twoLinePreview.some(call=>call.text==='and a second line'),'explicit two-line message stays on two clear lines');
  harness.message.value=`${'A'.repeat(70)}\n${'界'.repeat(69)}`;
  harness.form.dispatch('input');
  assert.equal(harness.counters.message.textContent,'140','a newline is counted and preserved');
  assert.ok(harness.form.reportValidity(),'multi-line international message at the limit is accepted');
  const lastRenderStart=harness.canvas.context.calls.map(call=>call.op).lastIndexOf('clearRect');
  const lastRender=harness.canvas.context.calls.slice(lastRenderStart);
  const longMessageLines=lastRender.filter(call=>call.op==='fillText'&&call.y>1000&&call.y<1280);
  assert.ok(longMessageLines.length<=6,'long international message wraps without overcrowding its region');
  for(const call of longMessageLines){
    const size=Number.parseInt(call.font.match(/(\d+)px/)?.[1]||'0',10);
    assert.ok(size>=32,`long message remains at least 32 canvas pixels: ${size}px`);
  }
  harness.previewDownload.click();
  await new Promise(resolve=>setImmediate(resolve));
  const longTextExport=harness.canvases.at(-1);
  assert.equal(longTextExport.width,1200);
  assert.equal(longTextExport.height,1600);
  assert.ok(longTextExport.context.calls.some(call=>call.op==='drawImage'&&call.image===harness.canvas),'long personalized text export uses the unchanged live artwork');
  const wrapped=harness.canvas.context.calls.filter(call=>call.op==='fillText'&&call.maxWidth&&call.y>680&&call.y<1400);
  for(const call of wrapped){
    const size=Number.parseFloat(call.font.match(/(\d+(?:\.\d+)?)px/)?.[1]||16);
    assert.ok([...call.text].length*size*.55<=call.maxWidth+1,`wrapped line fits: ${call.text.slice(0,24)}`);
  }
});

test('all nine designs support optional photos, replacement, removal, invalid files and delayed image safety',async()=>{
  for(const designId of designs){
    await harness.openDesign(designId);
    assert.equal(harness.photoField.hidden,false,`${designId} allows photo selection`);
    assert.equal(harness.removePhoto.hidden,true,'no photo is required');
    const initialFrame=()=>{
      const calls=harness.canvas.context.calls;
      const frameStart=calls.map(call=>call.op).lastIndexOf('clearRect');
      return calls.slice(frameStart);
    };
    assert.equal(initialFrame().filter(call=>call.op==='drawImage').length,0,`${designId} retains its complete original artwork when no photo is chosen`);
    assert.ok(initialFrame().some(call=>call.op==='fillText'&&call.text===designSymbols[designId]),`${designId} keeps its original emblem without a photo`);
    const framePhotos=()=>{
      const calls=harness.canvas.context.calls;
      const frameStart=calls.map(call=>call.op).lastIndexOf('clearRect');
      return calls.slice(frameStart).filter(call=>call.op==='drawImage');
    };
    const select=photo=>{harness.photo.files=[photo];harness.photo.dispatch('change');return harness.createdObjectUrls.at(-1);};
    const loadAndCheck=photo=>{
      harness.finishImage(photo.id);
      assert.equal(harness.removePhoto.hidden,false,`${designId} shows removal after load`);
      assert.equal(framePhotos().at(-1)?.image.file.id,photo.id,`${designId} draws the newly loaded File object`);
      const [x,y,width,height]=framePhotos().at(-1).args;
      assert.ok(Math.abs(width/height-photo.width/photo.height)<0.001,`${designId} preserves photo aspect ratio without distortion (${width}x${height}, source ${photo.width}x${photo.height})`);
      assert.ok(Math.min(width,height)>=290,`${designId} crop fills the circular photo frame`);
      assert.equal(x+width/2,600,`${designId} photo crop stays horizontally centered`);
      assert.equal(y+height/2,400,`${designId} photo crop stays vertically centered`);
      assert.match(harness.status.textContent,/browser only/i);
      if(Math.min(photo.width,photo.height)<435)assert.match(harness.status.textContent,/may look soft.*300 DPI quality cannot be assured/i,`${designId} warns about low-resolution print quality without blocking`);
    };
    const a={id:'A',type:'image/jpeg',size:1024,width:600,height:400,deferLoad:true};
    const urlA=select(a);
    assert.equal(framePhotos().length,0,'canvas waits for the new image load before drawing it');
    loadAndCheck(a);

    const b={id:'B',type:'image/webp',size:2048,width:400,height:800,deferLoad:true};
    const urlB=select(b);
    assert.ok(harness.revokedObjectUrls.includes(urlA),'replacing A revokes its object URL');
    assert.equal(framePhotos().length,0,'replacement clears the old image while B loads');
    loadAndCheck(b);

    const c={id:'C',type:'image/jpg',size:4096,width:450,height:450,deferLoad:true};
    const urlC=select(c);
    assert.ok(harness.revokedObjectUrls.includes(urlB),'replacing B revokes its object URL');
    assert.equal(framePhotos().length,0,'replacement clears B while C loads');
    loadAndCheck(c);

    harness.removePhoto.click();
    assert.equal(harness.removePhoto.hidden,true,'remove clears selected photo immediately');
    assert.equal(harness.photo.value,'','remove clears the file input');
    assert.ok(harness.revokedObjectUrls.includes(urlC),'removing C revokes its object URL');
    assert.equal(framePhotos().length,0,'removed photo is absent from the redrawn canvas');
    assert.ok(initialFrame().some(call=>call.op==='fillText'&&call.text===designSymbols[designId]),`${designId} restores its original emblem after removal`);
    assert.match(harness.status.textContent,/removed/i);

    const urlAAgain=select(a);
    assert.notEqual(urlAAgain,urlA,'reselecting the same File gets a fresh object URL');
    loadAndCheck(a);

    const late={id:`${designId}-late`,type:'image/jpeg',size:1024,width:320,height:240,deferLoad:true};
    const lateUrl=select(late);
    const lateImage=harness.pendingImages.at(-1);
    const lateLoad=lateImage.onload;
    const newest={id:`${designId}-newest`,type:'image/jpeg',size:1024,width:640,height:480,deferLoad:true};
    select(newest);
    lateLoad();
    assert.equal(framePhotos().length,0,'a stale load callback cannot repaint the previous image');
    assert.ok(harness.revokedObjectUrls.includes(lateUrl),'superseded pending image URL is revoked');
    loadAndCheck(newest);
    harness.previewDownload.click();
    await new Promise(resolve=>setImmediate(resolve));
    const photoPreview=harness.canvases.at(-1);
    assert.ok(photoPreview.context.calls.some(call=>call.op==='drawImage'&&call.image===harness.canvas),`${designId} watermarked preview export includes the selected photo artwork`);
    assert.ok(photoPreview.context.calls.some(call=>call.op==='fillText'&&call.text.includes('PREVIEW ONLY')),`${designId} photo preview remains watermarked`);
  }

  for(const invalid of [
    {id:'gif',type:'image/gif',size:100,width:100,height:100},
    {id:'big-file',type:'image/png',size:5*1024*1024+1,width:100,height:100},
    {id:'big-image',type:'image/png',size:100,width:6000,height:6000},
    {id:'corrupt',type:'image/png',size:100,corrupt:true},
    {id:'url-error',type:'image/png',size:100,createError:true}
  ]){
    harness.photo.files=[invalid];harness.photo.dispatch('change');
    assert.match(harness.status.textContent,/Choose|could not|too large/i);
    assert.equal(harness.removePhoto.hidden,true);
  }

});

test('localhost-only export renders each design natively and produces inspected 6x8 and A4 PDFs',async()=>{
  const {makePdfsFromCanvas}=await import('../export-engine.mjs');
  const productionHarness=createHarness('www.homofyretails.com');
  assert.equal(productionHarness.window.HOMOFY_LOCAL_EXPORT,undefined,'production hostname receives no local export API');
  assert.match(fs.readFileSync(path.join(root,'dev-export.html'),'utf8'),/localHosts\.has\(location\.hostname\)/,'dev controls are gated on localhost');

  const localHarness=createHarness('localhost');
  const localExport=localHarness.window.HOMOFY_LOCAL_EXPORT;
  assert.ok(localExport,'localhost has the isolated QA export API');
  for(let index=0;index<designs.length;index++){
    const id=designs[index];
    await localHarness.openDesign(id);
    const photo={id:`photo-${id}`,type:'image/webp',size:2048,width:index%2?900:400,height:index%2?400:900};
    const rendered=await localExport.render({designId:id,recipient:'Zoë Recipient',sender:'Avery Sender',message:'A long first line for testing\nand a second personal line.',photo});
    assert.equal(rendered.canvas.width,2400,`${id} HD source width is native`);
    assert.equal(rendered.canvas.height,3200,`${id} HD source height is native`);
    assert.ok(rendered.canvas.context.calls.some(call=>call.op==='drawImage'&&call.image.file.id===photo.id),`${id} export uses selected photo pixels`);
    const sourceCalls=rendered.canvas.context.calls;
    assert.ok(sourceCalls.some(call=>call.op==='fillText'&&call.text==='Zoë Recipient'),`${id} HD render contains recipient`);
    assert.ok(sourceCalls.some(call=>call.op==='fillText'&&call.text==='With love, Avery Sender'),`${id} HD render contains sender`);
    assert.ok(sourceCalls.some(call=>call.op==='fillText'&&call.text.includes('A long first line')),`${id} HD render contains first message line`);
    assert.ok(sourceCalls.some(call=>call.op==='fillText'&&call.text.includes('second personal line')),`${id} HD render contains second message line`);
    assert.ok(!sourceCalls.some(call=>call.op==='fillText'&&call.text.includes('PREVIEW ONLY')),`${id} local paid-artwork QA render has no preview mark`);
    assert.ok(localHarness.canvas.context.calls.some(call=>call.op==='fillText'&&call.text.includes('PREVIEW ONLY')),`${id} customer preview remains watermarked`);
    const photoDraw=sourceCalls.find(call=>call.op==='drawImage'&&call.image.file.id===photo.id);
    const [x,y,width,height]=photoDraw.args;
    assert.ok(Math.abs(width/height-photo.width/photo.height)<0.001,`${id} export crop preserves natural image ratio`);
    if(Math.min(photo.width,photo.height)<435)assert.match(rendered.photoWarning,/300 DPI quality cannot be assured/);

    const pdfs=await makePdfsFromCanvas(rendered.canvas);
    const sixByEight=await inspectPdf(pdfs.sixByEight);
    const a4=await inspectPdf(pdfs.a4);
    assert.deepEqual([sixByEight.width,sixByEight.height],[432,576],`${id} actual parsed 6x8 PDF page points`);
    assert.deepEqual([a4.width,a4.height],[595.276,841.89],`${id} actual parsed A4 PDF page points`);
    assert.deepEqual([sixByEight.imageWidth,sixByEight.imageHeight],[2400,3200],`${id} PDF contains native-size artwork image`);
    assert.deepEqual([a4.imageWidth,a4.imageHeight],[2400,3200],`${id} A4 PDF contains native-size artwork image`);
    assert.deepEqual(sixByEight.rgb,a4.rgb,`${id} both PDFs embed identical personalized pixels`);
    assert.match(sixByEight.source,/432 0 0 576 0 0 cm/,`${id} 6x8 PDF places artwork without stretch or crop`);
    assert.match(a4.source,/540 0 0 720 27\.638 60\.945 cm/,`${id} A4 PDF centers the proportional artwork`);
    assert.match(a4.source,/Print at Actual Size \/ 100%; do not scale to fit/);
    assert.match(a4.source,/0\.45 G 0\.55 w/,'A4 PDF contains vector cutting guides');
  }
  const longRender=await localExport.render({
    designId:'birthday-cake',recipient:'W'.repeat(36),sender:'W'.repeat(36),
    message:`${'A'.repeat(70)}\n${'界'.repeat(69)}`
  });
  const longCalls=longRender.canvas.context.calls.filter(call=>call.op==='fillText');
  assert.ok(longCalls.some(call=>call.text==='W'.repeat(36)),'HD output accepts a maximum recipient name');
  assert.ok(longCalls.some(call=>call.text.includes('With love')),'HD output retains a wrapped maximum sender name');
  const longMessageCalls=longCalls.filter(call=>call.y>=1025&&call.y<=1255);
  assert.ok(longMessageCalls.length>2&&longMessageCalls.length<=6,'long multiline message wraps within its artwork region');
  const lockedHtml=html;
  assert.match(lockedHtml,/Secure checkout unavailable/);
  assert.match(lockedHtml,/disabled aria-disabled="true"/,'paid customer checkout remains disabled');
});

test('pricing is centralized, selectable by market, and checkout has no frontend success path',async()=>{
  assert.equal(pricingConfig.markets.IN.launchMinor,7900);
  assert.equal(pricingConfig.markets.IN.regularMinor,9900);
  assert.equal(pricingConfig.markets.INTL.launchMinor,249);
  assert.equal(pricingConfig.markets.INTL.regularMinor,299);
  assert.equal(pricingConfig.format('IN',7900),'₹79');
  assert.equal(pricingConfig.format('INTL',249),'$2.49');
  assert.deepEqual(pricingConfig.formats.map(format=>format.id),['hd-png','six-by-eight-pdf','a4-pdf']);
  assert.match(pricingConfig.formats[0].label,/2400 × 3200/);
  assert.match(pricingConfig.formats[1].label,/6 × 8 inches/);
  assert.match(pricingConfig.formats[2].label,/210 × 297 mm/);
  assert.throws(()=>pricingConfig.format('UNKNOWN',10),/Invalid pricing/);
  await harness.openDesign('birthday-bloom');
  harness.marketSelect.value='INTL';harness.marketSelect.dispatch('change');
  assert.match(harness.currentPrice.textContent,/\$2\.49.*\$2\.99/);
  assert.match(harness.grid.innerHTML,/\$2\.49 launch/);
  assert.match(appSource,/form\.addEventListener\('submit',event=>event\.preventDefault\(\)\)/);
  assert.doesNotMatch(appSource,/mailto:|createPayment|paymentSuccess|unlockDownload/i);
  assert.match(html,/mailto:homofyretails@gmail\.com/,'support contact remains available without an email purchase flow');
});

test('provider boundaries fail closed until configured; no payment SDK or secret is present',async()=>{
  const [{razorpay},{paypal}]=await Promise.all([
    import('../backend/providers/razorpay.mjs'),import('../backend/providers/paypal.mjs')
  ]);
  for(const provider of [razorpay,paypal]){
    for(const operation of ['createOrder','captureOrder','verifyWebhook','refund']){
      await assert.rejects(provider[operation](),/not configured\. No payment request was sent/);
    }
  }
  const example=fs.readFileSync(path.join(root,'.env.example'),'utf8');
  assert.match(example,/^RAZORPAY_KEY_SECRET=$/m);
  assert.match(example,/^PAYPAL_CLIENT_SECRET=$/m);
  assert.ok(fs.existsSync(path.join(root,'backend/order-model.schema.json')));
});

test('mobile menu toggles, all navigation links close it, escape, and outside click',()=>{
  assert.deepEqual(harness.navLinks.map(link=>link.href),['#shop','#how','#faq','#contact']);
  for(const link of harness.navLinks){
    harness.menuButton.click();
    assert.equal(harness.menuButton.getAttribute('aria-expanded'),'true');
    link.click();
    assert.equal(harness.menuButton.getAttribute('aria-expanded'),'false');
  }
  harness.menuButton.click();
  for(const callback of harness.document._listeners.keydown||[])callback({key:'Escape'});
  assert.equal(harness.menuButton.getAttribute('aria-expanded'),'false');
  harness.menuButton.click();
  for(const callback of harness.document._listeners.click||[])callback({target:new FakeElement()});
  assert.equal(harness.menuButton.getAttribute('aria-expanded'),'false');
});

test('all in-page links resolve; footer, contact, policy and responsive rules exist',()=>{
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]));
  for(const [,fragment] of html.matchAll(/href="#([^"]+)"/g))assert.ok(ids.has(fragment),`#${fragment} target exists`);
  for(const file of ['retailers.html','style.css','app.js','assets/brand/favicon.png','assets/brand/homofy-cards-logo-header-transparent.webp','assets/brand/homofy-cards-logo-footer-transparent.webp'])assert.ok(fs.existsSync(path.join(root,file)),`${file} exists`);
  for(const policy of ['privacy.html','terms.html','refunds.html','delivery.html'])assert.ok(html.includes(`href="${policy}"`),`${policy} is directly linked`);
  assert.ok(html.includes('mailto:homofyretails@gmail.com'),'general support contact exists');
  assert.ok(!html.includes('order-fallback'),'product purchase email fallback is removed');
  assert.match(html,/class="header-cta" href="#shop"[^>]*>Find your card/,'Find your card points to the shop');
  assert.match(css,/@media\s*\(max-width:\s*900px\)/);
  assert.match(css,/@media\s*\(max-width:\s*650px\)/);
  assert.match(css,/@media\s*\(max-width:\s*380px\)/);
  assert.match(css,/\.product-dialog/);
  assert.match(css,/\.preview-wrap canvas\s*\{[^}]*height:\s*min\(66vh,\s*508px\)/s,'desktop preview height supports a roughly 380px card while preserving its ratio');
  assert.match(css,/aspect-ratio:\s*3\s*\/\s*4/,'preview preserves the card ratio');
  assert.match(css,/\.personalise\s*\{[^}]*overflow-y:\s*auto/s,'personalization form scrolls independently');
  assert.match(css,/\.preview-wrap canvas\s*\{[^}]*height:\s*min\(34dvh,\s*300px\)/s,'mobile preview scales to the viewport');
  assert.match(css,/\.filters\s*\{[^}]*overflow-x:\s*auto/s,'mobile occasion filters scroll inside their row');
  assert.match(css,/\.personalise input:not\(\[type=file\]\), \.personalise textarea\s*\{[^}]*width:\s*100%/s,'narrow-screen form controls fit their panel');
  assert.match(css,/\.request-button\s*\{[^}]*width:\s*100%/s,'checkout status button remains full width');
  assert.match(css,/body\s*\{[^}]*font:\s*600\s+16px/,'global body typography is semibold');
  assert.match(css,/\.product-meta span\s*\{[^}]*font-size:\s*13px;\s*font-weight:\s*700/,'product format text is readable');
  assert.match(css,/\.field-note\s*\{[^}]*font-size:\s*14px;\s*color:\s*var\(--muted\);\s*font-weight:\s*600/,'dialog counters and instructions are readable');
  assert.match(css,/\.header-cta\s*\{[^}]*white-space:\s*nowrap/s,'mobile header CTA stays on one line');
  assert.match(css,/\.site-header\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+36px/s,'mobile header reserves separate logo, CTA and menu columns');
  assert.match(css,/\.header-logo\s*\{[^}]*width:\s*clamp\(118px,\s*37vw,\s*160px\)/s,'mobile logo scales within its layout space');
  assert.match(css,/\.hero-copy\s*\{[^}]*min-width:\s*0/,'mobile hero copy can shrink without forcing page overflow');
  assert.match(css,/\.hero h1\s*\{[^}]*overflow-wrap:\s*anywhere/s,'mobile hero heading wraps instead of clipping');
  assert.match(css,/\.filters\s*\{[^}]*scrollbar-width:\s*none/s,'occasion filter scrollbar is visually hidden');
  assert.match(css,/\.occasion-strip::-webkit-scrollbar, \.filters::-webkit-scrollbar\s*\{[^}]*display:\s*none/s,'WebKit scrollbars are hidden without disabling row scrolling');
  assert.match(css,/\.product-art\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*4\.5/s,'mobile catalogue artwork keeps its portrait panel ratio');
  assert.match(css,/@media\s*\(min-width:\s*381px\) and \(max-width:\s*650px\)\s*\{[\s\S]*?\.art-card \.art-foot\s*\{[^}]*font-size:\s*10px/s,'two-column phone thumbnails fit their footer captions');
  assert.match(css,/\.footer-policies a\s*\{[^}]*min-height:\s*44px/s,'mobile footer links have comfortable tap targets');
  assert.match(css,/\.personalise input\[type=file\]\s*\{[^}]*max-width:\s*100%/s,'mobile photo picker remains within the dialog');
  assert.match(fs.readFileSync(path.join(root,'page.css'),'utf8'),/\.page-footer-nav a\s*\{[^}]*min-height:\s*44px/s,'informational page footer links remain easy to tap');
  for(const width of [360,375,390,412,430]){
    const padding=Math.min(18,Math.max(14,width*.04));
    const logo=width<=380?Math.min(138,Math.max(125,width*.36)):Math.min(160,Math.max(118,width*.37));
    const required=logo+120+36+16;
    assert.ok(required<=width-padding*2,`mobile header control budget fits at ${width}px`);
  }
});

test('six informational pages serve locally, link together, and describe current launch status honestly',async t=>{
  const pages=['about.html','contact.html','terms.html','privacy.html','refunds.html','delivery.html'];
  const server=http.createServer((request,response)=>{
    const requested=decodeURIComponent(new URL(request.url,'http://127.0.0.1').pathname).replace(/^\/+/, '')||'index.html';
    const file=path.resolve(root,requested);
    if(!file.startsWith(root+path.sep)&&file!==path.join(root,'index.html')){response.writeHead(403);response.end();return;}
    if(!fs.existsSync(file)){response.writeHead(404);response.end();return;}
    response.writeHead(200,{'content-type':file.endsWith('.html')?'text/html; charset=utf-8':'text/plain; charset=utf-8'});
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}/`;
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]));
  const allPages=['index.html',...pages];
  for(const page of allPages){
    const response=await fetch(new URL(page,base));
    assert.equal(response.status,200,`${page} serves successfully`);
    const source=await response.text();
    assert.match(source,/<title>[^<]+<\/title>/,`${page} has a page title`);
    assert.match(source,/<meta name="description" content="[^"]+">/i,`${page} has a search description`);
    assert.match(source,/class="brand-by">A brand by Homofy Retails<\/small>/,`${page} identifies the parent brand in its footer`);
    if(page!=='index.html'){
      assert.match(source,/href="https:\/\/www\.homofyretails\.com\//,`${page} has a canonical URL`);
      assert.match(source,/class="page-footer-nav"[\s\S]*?href="delivery\.html"/,`${page} footer links to all six company/policy pages`);
      assert.match(source,/id="page-navigation"/);
      assert.match(source,/class="menu-toggle"[^>]*aria-expanded="false"/);
      assert.match(source,/site-nav\.js/);
    }
    for(const [,fragment] of source.matchAll(/href="(?:index\.html)?#([^"/]+)"/g))assert.ok(ids.has(fragment),`${page} #${fragment} in-page target exists`);
    for(const [,localPath] of source.matchAll(/(?:href|src)="(?!https?:|mailto:|#)([^"?#]+\.(?:css|js|png|webp))"/g))assert.ok(fs.existsSync(path.join(root,localPath)),`${page} local asset ${localPath} exists`);
  }
  for(const page of pages)assert.ok(html.includes(`href="${page}"`),`homepage links to ${page}`);
  const contact=fs.readFileSync(path.join(root,'contact.html'),'utf8');
  assert.match(contact,/mailto:homofyretails@gmail\.com/,'contact uses the support address already in the project');
  const about=fs.readFileSync(path.join(root,'about.html'),'utf8');
  assert.match(about,/HOMOFY CARDS is a customer-facing greeting-card brand by Homofy Retails/,'About explains the brand relationship');
  assert.match(about,/Legal seller identity:<\/strong> \[TO BE VERIFIED AGAINST PAN \/ BUSINESS RECORDS BEFORE CHECKOUT\]/,'About uses an explicit legal seller placeholder');
  for(const page of ['terms.html','privacy.html','refunds.html','delivery.html']){
    const source=fs.readFileSync(path.join(root,page),'utf8');
    assert.match(source,/checkout/i,`${page} explains current checkout status`);
    assert.match(source,/Legal seller identity:<\/strong> \[TO BE VERIFIED AGAINST PAN \/ BUSINESS RECORDS BEFORE CHECKOUT\]/,`${page} leaves legal seller verification explicit`);
    assert.doesNotMatch(source,/(?:tel:|\+?\d[\d\s().-]{8,}\d)/i,`${page} contains no invented phone number`);
  }
  assert.equal((html.match(/<script src="app\.js" defer><\/script>/g)||[]).length,1,'homepage initializes the working card app only once');
  assert.match(html,/Secure checkout unavailable/);
  assert.match(fs.readFileSync(path.join(root,'sitemap.xml'),'utf8'),/delivery\.html/);
});

test('staging bundle is isolated, noindex, link-complete, and excludes local or production files',async t=>{
  const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),'homofy-cards-staging-test-'));
  const output=path.join(tempRoot,'public');
  t.after(()=>fs.rmSync(tempRoot,{recursive:true,force:true}));
  const result=spawnSync(process.execPath,[path.join(root,'scripts','prepare-staging.mjs'),output],{encoding:'utf8'});
  assert.equal(result.status,0,`${result.stderr}\n${result.stdout}`);

  const expected=['index.html','about.html','contact.html','terms.html','privacy.html','refunds.html','delivery.html','style.css','page.css','app.js','pricing-config.js','site-nav.js','sitemap.xml','robots.txt','_headers'];
  for(const file of expected)assert.ok(fs.existsSync(path.join(output,file)),`${file} is present in the staging bundle`);
  for(const file of ['dev-export.html','retailers.html','CNAME','.env','backend','docs','tests'])assert.ok(!fs.existsSync(path.join(output,file)),`${file} is excluded from public staging`);
  for(const file of expected.filter((name)=>name.endsWith('.html'))){
    const source=fs.readFileSync(path.join(output,file),'utf8');
    assert.match(source,/<meta name="robots" content="noindex, nofollow, noarchive">/,`${file} is marked noindex`);
    assert.doesNotMatch(source,/https:\/\/www\.homofyretails\.com/,`${file} has no old-site metadata URL`);
    for(const [,asset] of source.matchAll(/(?:href|src)="(?!https?:|mailto:|#|data:)([^"?#]+)"/g)){
      const clean=decodeURIComponent(asset).replace(/^\//,'');
      if(clean.endsWith('.html')||/\.(?:css|js|png|webp)$/.test(clean))assert.ok(fs.existsSync(path.join(output,clean)),`${file} reference ${clean} resolves`);
    }
  }
  assert.match(fs.readFileSync(path.join(output,'robots.txt'),'utf8'),/Disallow: \/\s*$/);
  assert.match(fs.readFileSync(path.join(output,'_headers'),'utf8'),/X-Robots-Tag: noindex, nofollow, noarchive/);
  assert.doesNotMatch(fs.readFileSync(path.join(output,'sitemap.xml'),'utf8'),/https:\/\/www\.homofyretails\.com/);
  assert.match(fs.readFileSync(path.join(output,'sitemap.xml'),'utf8'),/https:\/\/cards\.homofyretails\.com/);

  const server=http.createServer((request,response)=>{
    const relative=decodeURIComponent(new URL(request.url,'http://127.0.0.1').pathname).replace(/^\/+/, '')||'index.html';
    const file=path.resolve(output,relative);
    if(!file.startsWith(output+path.sep)){response.writeHead(403);response.end();return;}
    if(!fs.existsSync(file)||fs.statSync(file).isDirectory()){response.writeHead(404);response.end();return;}
    response.writeHead(200,{'content-type':file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':file.endsWith('.js')?'text/javascript; charset=utf-8':file.endsWith('.png')?'image/png':file.endsWith('.webp')?'image/webp':'text/plain; charset=utf-8'});
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}/`;
  const served=[...expected.filter((file)=>file.endsWith('.html')),'style.css','page.css','app.js','pricing-config.js','site-nav.js','assets/brand/favicon.png','assets/brand/homofy-cards-logo-header-transparent.webp','assets/brand/homofy-cards-logo-footer-transparent.webp','assets/brand/homofy-cards-social.png'];
  for(const file of served){const response=await fetch(new URL(file,base));assert.equal(response.status,200,`${file} serves from the isolated staging bundle`);}
  assert.equal((await fetch(new URL('dev-export.html',base))).status,404,'local export QA page is not publicly available in the staging bundle');
});
