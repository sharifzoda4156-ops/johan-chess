import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const url=process.env.WEB_URL||'http://127.0.0.1:4174/johan-chess/';
const browser=await chromium.launch({headless:true});
async function boardBox(page,selector){
 const b=await page.locator(selector).boundingBox();assert.ok(b,'Board visible: '+selector);
 const v=page.viewportSize();
 assert.ok(b.width>120&&Math.abs(b.width-b.height)<2,'Board is square');
 assert.ok(b.x>=-1&&b.y>=-1&&b.x+b.width<=v.width+1&&b.y+b.height<=v.height+1,'Board stays within viewport');
 return b;
}
function stable(a,b){for(const k of ['x','y','width','height'])assert.ok(Math.abs(a[k]-b[k])<=1,'Board moved: '+k+' '+a[k]+' → '+b[k]);}
const pgn='[White "Test"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
try{
 for(const viewport of [{width:390,height:844},{width:1280,height:800},{width:844,height:390}]){
  const page=await browser.newPage({viewport});
  await page.addInitScript(()=>{try{localStorage.setItem('jc-engine-mode-v1','lite');}catch{}}); // без окна «Полный движок» в смоук-тесте
  const errors=[],failed=[],diag=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')diag.push('console: '+m.text());});
  page.on('requestfailed',r=>diag.push('requestfailed '+r.url()));
  page.on('response',r=>{if(r.url().startsWith(url)&&r.status()>=400)failed.push(r.status()+' '+r.url());});
  // Keep smoke tests independent of upstream availability.
  await page.route('https://raw.githubusercontent.com/**',r=>r.abort());
  await page.route('https://github.com/**',r=>r.abort());
  let lichessCalls=0;
  await page.route('https://lichess.org/game/export/**',async route=>{
   assert.equal(route.request().url(),'https://lichess.org/game/export/Ab12Cd34');
   lichessCalls++;
   await route.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'application/x-chess-pgn'},body:lichessCalls===1?'[Result "*"]\n\n1. e4 *':pgn});
  });
  await page.addInitScript(()=>{const W=window.Worker;if(!W)return;window.__jcWorkers=0;window.Worker=class extends W{constructor(...a){super(...a);window.__jcWorkers++;}};});
  await page.goto(url,{waitUntil:'load'});
  await page.waitForFunction(()=>document.querySelector('#homePlayed').textContent!=='—');
  assert.equal(await page.locator('html').getAttribute('data-hosting'),'pages');
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('img.brand-logo')].every(img=>img.complete&&img.naturalWidth>0)),'Brand & watermark SVGs loaded');

  // Home: список Онлайн → Друг → Бот → Анализ, без вкладок и сетки контролей времени
  const homeGeom=await page.evaluate(()=>{
   const actions=[...document.querySelectorAll('.lobby-actions .lobby-action-btn')];
   const stats=document.querySelector('.home-stats').getBoundingClientRect();
   const nav=document.querySelector('.bottom-nav').getBoundingClientRect();
   return {order:actions.map(e=>e.dataset.go),widths:actions.map(e=>e.getBoundingClientRect().width),statsBottom:stats.bottom,navTop:nav.top,legacy:document.querySelectorAll('[data-home-tab],[data-quick-play],[data-quick-online],.quick-tile').length};
  });
  assert.deepEqual(homeGeom.order,['online','friend','play-bot','review'],'Home order: online, friend, bot, analysis');
  assert.equal(homeGeom.legacy,0,'No quick-start grid or home tabs');
  for(const w of homeGeom.widths)assert.ok(Math.abs(w-homeGeom.widths[0])<=1,'Lobby action rows share exact width');
  if(viewport.height>=800)assert.ok(homeGeom.statsBottom<=homeGeom.navTop+2,'Home lobby fits above bottom nav');

  // Play with a Friend (zero-login): auto-creates SVG QR code, invite URL, and persistent Guest ID
  await page.locator('.lobby-actions [data-go="friend"]').first().click();
  await page.locator('#friendQr svg').waitFor({state:'visible'}).catch(e=>{throw new Error(e.message+'\nPage errors: '+JSON.stringify(errors)+'\nFailed: '+JSON.stringify(failed)+'\nDiag: '+JSON.stringify(diag));});
  const friendCheck=await page.evaluate(()=>({
   viewBox:document.querySelector('#friendQr svg')?.getAttribute('viewBox')||'',
   inviteUrl:document.querySelector('#friendInviteUrl')?.value||'',
   guestCode:document.querySelector('#friendGuestCode')?.textContent||'',
   guestName:document.querySelector('#friendGuestName')?.value||'',
  }));
  assert.match(friendCheck.viewBox,/^0 0 \d+ \d+$/,'Friend QR SVG must have valid viewBox');
  assert.ok(friendCheck.inviteUrl.includes('?friend=')&&friendCheck.inviteUrl.includes('&tc='),'Friend invite URL generated');
  assert.match(friendCheck.guestCode,/^ID: [A-Z0-9]{4}$/,'Persistent Guest ID code shown');
  assert.ok(friendCheck.guestName.length>=3,'Guest name populated');
  await page.locator('[data-tab="home"]').click();

  // Online Lichess screen must be enabled on Web (not Android-only stub)
  await page.locator('.lobby-actions [data-go="online"]').first().click();
  assert.equal(await page.locator('#onlineLogin').isDisabled(),false,'Web Lichess login button must be enabled');
  assert.equal((await page.locator('#onlineStatus').textContent()).includes('Android-сборка'),false,'Web Online must not show Android-only stub');
  await page.locator('[data-tab="profile"]').click();
  await page.locator('#profileAwards .profile-award').first().waitFor();
  assert.match(await page.locator('#profileGuestBadge').textContent(),/Гостевой ID: [A-Z0-9]{4}/,'Profile shows persistent Guest ID');
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('#profileAwards img')].every(img=>img.complete&&img.naturalWidth>0)),'Award SVGs loaded');
  assert.equal(await page.locator('#soundEnabled').isChecked(),true,'Sound enabled by default');

  // Puzzles: Classic focus board fits viewport cleanly across mobile, desktop, and landscape
  await page.locator('[data-tab="puzzles"]').click();
  await page.locator('#modeClassic').click();
  await page.locator('#classicStart').click();
  await page.locator('#puzzleBoard [data-square]').first().waitFor({timeout:30000});
  assert.equal(await page.locator('#puzzleBoard [data-square]').count(),64);
  await boardBox(page,'#puzzleBoard');
  await page.locator('#journeyBack').click();

  // Study tab opens the coach; Library is one tap away
  await page.locator('[data-tab="coach"]').click();
  await page.locator('[data-screen="coach"] [data-go="library"]').first().click();
  await page.waitForFunction(()=>Number(document.querySelector('#studyOpeningCount').textContent)>0);
  assert.equal(await page.locator('#studyBoard [data-square]').count(),64);
  await page.locator('#studyNext').click();
  assert.equal(await page.locator('#studyOpeningAsk').isVisible(),true);

  // Review: unified Lichess URL & PGN import, keyboard nav, check highlight & material
  await page.locator('[data-tab="home"]').click();
  await page.locator('[data-go="review"]').first().click();
  const revAlign=await page.evaluate(()=>{
   const d=document.querySelector('#depth').getBoundingClientRect();
   const em=document.querySelector('#engineMode');const a=(em&&em.offsetParent?em:document.querySelector('#analyze')).getBoundingClientRect();
   return {dTop:d.top,dBottom:d.bottom,dHeight:d.height,aTop:a.top,aBottom:a.bottom,aHeight:a.height};
  });
  assert.ok(Math.abs(revAlign.dTop-revAlign.aTop)<=1&&Math.abs(revAlign.dBottom-revAlign.aBottom)<=1,'Depth select and Analyze button must align horizontally');
  await page.locator('#pgn').fill('https://lichess.org/Ab12Cd34abcd');
  assert.equal(await page.locator('#analyze').isDisabled(),false,'Analyze button unlocks immediately when text is pasted into #pgn');
  await page.locator('#load').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Нет завершённых'));
  await page.locator('#pgn').fill('https://lichess.org/Ab12Cd34');
  await page.locator('#load').click();
  await page.locator('#board [data-square="e2"]').waitFor();
  assert.equal(lichessCalls,2);
  if(viewport.width<900)await page.locator('#reviewCloseBoard').click();
  else{assert.ok(await page.locator('#review .report').isVisible(),'Desktop review shows report side by side');await page.evaluate(()=>{const d=document.getElementById('importSource');if(d)d.open=true;});}
  await page.locator('#pgn').fill(pgn);
  await page.locator('#load').click();
  await page.locator('#board [data-square="e2"]').waitFor();
  assert.equal(await page.locator('#board [data-square]').count(),64);
  const reviewBox=await boardBox(page,'#board');
  await page.keyboard.press('End');
  await page.waitForFunction(()=>document.querySelector('#board [data-square="e8"]')?.classList.contains('in-check'));
  assert.ok((await page.locator('#reviewBottomMat').textContent()).includes('+1'),'Material strip shows +1 pawn');
  await page.keyboard.press('Home');
  await page.locator('#next').click();
  stable(reviewBox,await boardBox(page,'#board'));
  await page.locator('#flip').click();
  stable(reviewBox,await boardBox(page,'#board'));
  // Interactive exploration on review board + return pill never overlaps board squares + Undo returns to main line
  await page.locator('#board [data-square="d7"]').click();
  await page.locator('#board [data-square="d5"]').click();
  await page.locator('#reviewExplorePill').waitFor({state:'visible'});
  // Live analysis (on by default): the trial position gets an eval, depth and top lines that deepen.
  const workersBefore=await page.evaluate(()=>window.__jcWorkers);
  await page.locator('#reviewLive .review-live-line').first().waitFor({timeout:25000});
  await page.waitForFunction(()=>/глубина (\d+)/.test(document.getElementById('reviewEvalDepth').textContent)&&Number(document.getElementById('reviewEvalDepth').textContent.match(/\d+/)[0])>=8,{},{timeout:25000});
  assert.notEqual(await page.locator('#reviewEvalText').textContent(),'—','Live analysis fills the eval bar in a trial line');
  const pillBox=await page.locator('#reviewExplorePill').boundingBox();
  const pillOverlaps=pillBox&&!(pillBox.x+pillBox.width<=reviewBox.x+1||pillBox.x>=reviewBox.x+reviewBox.width-1||pillBox.y+pillBox.height<=reviewBox.y+1||pillBox.y>=reviewBox.y+reviewBox.height-1);
  assert.equal(pillOverlaps,false,'Return-to-game pill must not overlap board squares');
  await page.locator('#reviewUndo').click();
  await page.locator('#reviewExplorePill').waitFor({state:'hidden'});
  // Ask Coach directly from Review board
  await page.locator('#reviewAskCoach').click();
  assert.equal(await page.locator('[data-screen="coach"]').isVisible(),true,'Ask Coach from review opens Coach screen');
  await page.waitForSelector('#aiHistory .ai-message.assistant',{timeout:2000});
  assert.ok((await page.locator('#aiHistory .ai-message.assistant').last().textContent()).length>40,'Built-in coach answers instantly without a token');
  assert.equal(await page.locator('#aiSetup').isVisible(),true,'Optional AI coach hint is shown');
  await page.locator('[data-tab="home"]').click();
  await page.locator('[data-go="review"]').first().click();
  if(viewport.width<900)await page.locator('#reviewOpenBoard').click();
  // 2-step Stockfish hint on review board
  await page.locator('#reviewHint').click();
  await page.waitForFunction(()=>document.querySelectorAll('#board .square.hint-piece').length===1,{},{timeout:25000});
  await page.locator('#reviewHint').click();
  await page.waitForFunction(()=>document.querySelectorAll('#board .board-arrows-layer polygon').length>=1);
  assert.ok(await page.evaluate(()=>window.__jcWorkers)<=workersBefore+1,'Live analysis and hints share one Stockfish worker');
  // Run fast Game Review analysis on Scholar's Mate (depth 10) on desktop viewport
  if(viewport.width>=1200){
   // Переключатель появляется после проверки файлов движка по сети: на живом сайте это не мгновенно.
   await page.locator('#engineModeLabel').waitFor({state:'visible',timeout:20000}).catch(()=>{});
   assert.ok(await page.locator('#engineModeLabel').isVisible(),'Переключатель «Сильный движок» виден на ПК');
   assert.equal(await page.locator('#engineMode option').count(),2);
   await page.locator('#depth').selectOption('10');
   await page.locator('#reviewAnalyze').click();
   await page.waitForFunction(()=>!document.getElementById('reviewAnalyze')?.classList.contains('running')&&document.querySelectorAll('#summary .gr-table .gr-row').length>=5,{},{timeout:60000});
   await page.locator('#reviewKeyMove').click();
   await page.waitForFunction(()=>document.querySelectorAll('#board .square-badge').length===1);
   assert.ok((await page.locator('#reviewMoveStrip .strip-badge').count())>=5,'Move strip shows Chess.com classification badges');
   assert.ok((await page.locator('#reviewEvalText').textContent()).length>0,'Eval Bar populated after analysis');
   // FEN position load + Stockfish MultiPV-3 analysis
   await page.evaluate(()=>{const d=document.getElementById('importSource');if(d)d.open=true;});
   await page.locator('#pgn').fill('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3');
   await page.locator('#load').click();
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Позиция FEN загружена'));
   await page.locator('#reviewAnalyze').click();
   await page.waitForFunction(()=>!document.getElementById('reviewAnalyze')?.classList.contains('running')&&document.querySelectorAll('#summary .fen-line-btn').length>=1,{},{timeout:60000});
  }
  // Regression: after picking a promotion piece the picker must disappear and the board must stay playable.
  await page.evaluate(()=>{const d=document.getElementById('importSource');if(d)d.open=true;});
  if(viewport.width<900&&await page.locator('#reviewCloseBoard').isVisible())await page.locator('#reviewCloseBoard').click();
  await page.locator('#pgn').fill('7r/pQRP4/7k/8/8/8/6K1/4q3 w - - 0 1');
  await page.locator('#load').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Позиция FEN загружена'));
  await page.locator('#board [data-square="d7"]').click();
  await page.locator('#board [data-square="d8"]').click();
  await page.locator('#reviewPromotion').waitFor({state:'visible'});
  await page.locator('#reviewPromoteq').click();
  await page.locator('#reviewPromotion').waitFor({state:'hidden'});
  assert.equal(await page.locator('#board [data-square="d8"]').getAttribute('aria-label'),'d8 wq');
  await page.locator('#board [data-square="e1"]').click();
  await page.locator('#board [data-square="e4"]').click({timeout:3000});
  assert.equal(await page.locator('#board [data-square="e4"]').getAttribute('aria-label'),'e4 bq','Board stays playable after promotion');
  if(viewport.width<900)await page.locator('#reviewCloseBoard').click();

  // Manual position editor -> review board with three live-line arrows
  await page.locator('#editorSource summary').click();
  await page.locator('#editorClear').click();
  for(const [tool,sq] of [['wK','e1'],['bK','e8'],['wR','a1']]){
   await page.locator(`[data-tool="${tool}"]`).click();
   await page.locator(`#editorBoard [data-square="${sq}"]`).click();
  }
  await page.locator('#editorOpen').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Позиция FEN загружена'));
  assert.equal(await page.locator('#pgn').inputValue(),'4k3/8/8/8/8/8/8/R3K3 w - - 0 1','Editor builds FEN');
  await page.waitForFunction(()=>document.querySelectorAll('#board .board-arrows-layer polygon').length===3,{},{timeout:30000});
  if(viewport.width<900)await page.locator('#reviewCloseBoard').click();
  // Direct Bot Setup ("Игра с ботом") from Home lobby (no duplicate intermediate Play Hub) + Drag & Drop
  await page.locator('[data-tab="home"]').click();
  await page.locator('.lobby-actions [data-go="play-bot"]').first().click();
  assert.equal(await page.locator('#playBotSheet h2').textContent(),'Игра с ботом');
  assert.equal(await page.locator('[data-screen=play]>.screen-back').isVisible(),true,'Bot setup uses the shared sub-screen back link');
  await page.locator('#playElo').fill('600');
  assert.equal(await page.locator('#playEloValue').textContent(),'~600');
  assert.equal(await page.locator('#playEloPresets [data-elo="2400"]').isVisible(),true);
  await page.locator('#playEloPresets [data-elo="2400"]').click();
  assert.equal(await page.locator('#playEloValue').textContent(),'~2400');
  await page.locator('#playEloPresets [data-elo="600"]').click();
  await page.locator('.play-accordion summary').first().click();
  await page.locator('#playBotTime').selectOption('free');
  assert.equal(await page.locator('#playBotTimeLabel').textContent(),'Без часов');
  await page.locator('#playBotStart').click();
  await page.locator('#playBoard [data-square="e2"]').waitFor();
  assert.equal(await page.locator('#playBoard [data-square]').count(),64);
  await page.waitForFunction(()=>document.querySelector('#playStatus').textContent.startsWith('Твой ход'),{},{timeout:30000});
  const playBox=await boardBox(page,'#playBoard');
  const e2=await page.locator('#playBoard [data-square="e2"]').boundingBox();
  const e4=await page.locator('#playBoard [data-square="e4"]').boundingBox();
  await page.mouse.move(e2.x+e2.width/2,e2.y+e2.height/2);
  await page.mouse.down();
  await page.mouse.move(e4.x+e4.width/2,e4.y+e4.height/2,{steps:6});
  await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('#playBoard [data-square="e4"]')?.getAttribute('aria-label')==='e4 wp');
  await page.waitForFunction(()=>document.querySelector('#playMoves').children.length>=2 && document.querySelector('#playStatus').textContent.startsWith('Твой ход'),{},{timeout:30000});
  stable(playBox,await boardBox(page,'#playBoard'));
  // Browse previous move and return to live
  await page.locator('#playPrevMove').click();
  await page.locator('#playLivePill').waitFor({state:'visible'});
  await page.locator('#playNextMove').click();
  await page.locator('#playLivePill').waitFor({state:'hidden'});
  // 2-step Stockfish hint: 1st tap highlights piece, 2nd tap draws arrow
  await page.locator('#playHint').click();
  await page.waitForFunction(()=>document.querySelectorAll('#playBoard .square.hint-piece').length===1,{},{timeout:20000});
  await page.locator('#playHint').click();
  await page.waitForFunction(()=>document.querySelectorAll('#playBoard .board-arrows-layer polygon').length===1);
  // Undo last move pair returns cleanly to start position
  await page.locator('#playUndo').click();
  await page.waitForFunction(()=>document.querySelector('#playMoves').children.length===0 && document.querySelector('#playBoard [data-square="e2"]')?.getAttribute('aria-label')==='e2 wp');
  await page.locator('#playOptionsBtn').click();
  await page.locator('#playCancel').click();
  await page.locator('[data-dialog="confirm"] [data-dialog-action="confirm"]').click();
  await page.locator('[data-tab="home"]').click();
  assert.deepEqual(errors,[]);
  assert.deepEqual(failed,[]);
  await page.close();
  console.log('Browser smoke passed:',viewport.width,viewport.height);
 }

 // Offline: after one visit the service worker serves the app without a network.
 {
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://raw.githubusercontent.com/**',r=>r.abort());
  await page.route('https://github.com/**',r=>r.abort());
  await page.goto(url,{waitUntil:'load'});
  const swInfo=await page.evaluate(()=>({href:location.href,secure:isSecureContext,sw:'serviceWorker' in navigator}));
  assert.ok(swInfo.sw,'Service Worker API available: '+JSON.stringify(swInfo));
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.waitForFunction(async()=>{const names=(await caches.keys()).filter(n=>n.startsWith('jc-app-'));if(!names.length)return false;return (await (await caches.open(names[0])).keys()).length>20;},null,{timeout:30000});
  await context.setOffline(true);
  await page.reload({waitUntil:'load'});
  await page.locator('[data-tab="home"]').waitFor({state:'visible'});
  await page.locator('[data-tab="home"]').click();
  await page.waitForFunction(()=>!!document.querySelector('#board, #playBoard, [data-screen="home"]'));
  assert.deepEqual(errors,[],'No script errors while offline');
  await context.close();
  console.log('Offline smoke passed');
 }
}finally{await browser.close();}
