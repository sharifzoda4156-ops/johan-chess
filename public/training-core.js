export const ELO_MIN=400,ELO_MAX=3050,ELO_CAP=3000,MAX_ELO=3050,ELO_STEP=50,DEFAULT_ELO=1200,ELO_PRESETS=[600,1000,1400,1800,2400],UCI_ELO_MIN=1320;
const clampElo=e=>Math.max(ELO_MIN,Math.min(ELO_MAX,Math.round((Number.isFinite(Number(e))?Number(e):DEFAULT_ELO)/ELO_STEP)*ELO_STEP));
export const normalizeElo=clampElo;
const ELO_TITLES=[[600,'Новичок'],[1000,'Начинающий'],[1400,'Любитель'],[1800,'Клубный игрок'],[2200,'Кандидат'],[2600,'Мастер'],[3001,'Супергроссмейстер'],[Infinity,'Полная сила Stockfish']];
export function eloTitle(elo){return ELO_TITLES.find(([max])=>elo<max)[1];}
// Таблица силы бота. >=1320: UCI_Elo; ниже: Skill Level 0–5 + ограничение глубины и времени.
export const isMaxElo=e=>clampElo(e)>=MAX_ELO;
export const botLabel=e=>isMaxElo(e)?'Максимум':String(clampElo(e));
// Максимум (3050): без UCI_LimitStrength — полная сила Stockfish (~3500+).
export function botStrength(elo){const e=clampElo(elo);if(e>=MAX_ELO)return {elo:e,limit:false,uciElo:null,skill:20,depth:null,movetime:null};if(e>=UCI_ELO_MIN)return {elo:e,limit:true,uciElo:e,skill:20,depth:null,movetime:null};const k=(e-ELO_MIN)/(1300-ELO_MIN),skill=Math.max(0,Math.min(5,Math.round(k*5)));return {elo:e,limit:false,uciElo:null,skill,depth:Math.max(1,Math.min(6,1+Math.round(k*5))),movetime:300};}
// Миграция старого индекса уровня Stockfish (0..20) в Эло.
const LEGACY_LEVEL_ELO={0:600,3:900,6:1200,10:1600,15:2000,20:2600};
export const legacyLevelToElo=l=>LEGACY_LEVEL_ELO[l]??DEFAULT_ELO;
export const CONTROLS={
 'free':{base:null,increment:0},
 '1+0':{base:60000,increment:0},
 '2+1':{base:120000,increment:1000},
 '3+0':{base:180000,increment:0},
 '3+2':{base:180000,increment:2000},
 '5+0':{base:300000,increment:0},
 '5+3':{base:300000,increment:3000},
 '10+0':{base:600000,increment:0},
 '10+5':{base:600000,increment:5000},
 '15+10':{base:900000,increment:10000},
 '30+0':{base:1800000,increment:0}
};
export const opposite=c=>c==='w'?'b':'w';
export const resultFor=c=>c==='w'?'1-0':'0-1';
export function clockText(ms){if(ms===null)return '∞';const s=Math.max(0,Math.ceil(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
export function liveClockText(ms){if(ms===null)return '∞';if(ms<=0)return '0:00.0';if(ms<20000){const tenths=Math.ceil(ms/100);const sec=Math.floor(tenths/10);return '0:'+String(sec).padStart(2,'0')+'.'+String(tenths%10);}return clockText(ms);}
export function makeClock(control,turn,now){const x=CONTROLS[control];if(!x)throw Error('Unknown time control');return {w:x.base,b:x.base,increment:x.increment,turn,since:now};}
export function remaining(clock,now){const next={w:clock.w,b:clock.b};if(next[clock.turn]!==null)next[clock.turn]=Math.max(0,next[clock.turn]-Math.max(0,now-clock.since));return next;}
export function nextClock(clock,now){const r=remaining(clock,now),c=clock.turn;if(r[c]===0)return null;if(r[c]!==null)r[c]+=clock.increment;return {...clock,...r,turn:opposite(c),since:now};}
export function terminal(game){if(game.isCheckmate())return {result:resultFor(opposite(game.turn())),reason:'Мат'};if(game.isStalemate())return {result:'1/2-1/2',reason:'Пат'};if(game.isInsufficientMaterial())return {result:'1/2-1/2',reason:'Недостаточно материала'};if(game.isThreefoldRepetition())return {result:'1/2-1/2',reason:'Троекратное повторение'};if(game.isDrawByFiftyMoves())return {result:'1/2-1/2',reason:'Правило 50 ходов'};return null;}
export function flagResult(game,loser){const winner=opposite(loser),pieces=game.board().flat().filter(p=>p&&p.color===winner&&p.type!=='k');return {result:pieces.length?resultFor(winner):'1/2-1/2',reason:pieces.length?'Время истекло':'Время истекло · у соперника только король'};}
export function adaptiveElo(elo,result,color){const e=clampElo(elo);return result===resultFor(color)?Math.min(ELO_CAP,clampElo(e+100)):result===resultFor(opposite(color))?clampElo(e-100):e;}
export function parseUci(uci){if(typeof uci!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))throw Error('Некорректный ход Stockfish');return {from:uci.slice(0,2),to:uci.slice(2,4),...(uci.length===5?{promotion:uci[4]}:{})};}
