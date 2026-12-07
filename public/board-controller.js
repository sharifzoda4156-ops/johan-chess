// Shared "select piece -> move -> promotion picker" logic used by every board mode
// (review, bot, online, friend, puzzles). A mode supplies the position and what to do with a move.
const PROMOTION_TYPES=['q','r','b','n'];

/**
 * @param {object} o
 * @param {()=>object|null} o.chess        current chess.js position (null = nothing to move)
 * @param {()=>boolean} [o.canMove]        false blocks all input (not your turn, busy, finished...)
 * @param {()=>string} [o.ownColor]        colour whose pieces can be selected (default: side to move)
 * @param {(move:object,via:'tap'|'drag')=>void} o.onMove
 * @param {()=>void} [o.onChange]          redraw after selection / promotion picker change
 * @param {()=>void} [o.beforeSelect]      called when a tap is about to (re)select a square
 */
export function createMoveInput({chess,canMove=()=>true,ownColor,onMove,onChange=()=>{},beforeSelect}){
 let selected=null,promotions=[];
 const legal=(from,to)=>{const c=chess();return c?c.moves({square:from,verbose:true}).filter(m=>to===undefined||m.to===to):[];};
 const blocked=()=>!chess()||promotions.length>0||!canMove();
 const play=(move,via)=>{selected=null;onMove(move,via);};
 const choose=(options,via)=>{if(options.length>1){promotions=options;onChange();return true;}if(options.length===1){play(options[0],via);return true;}return false;};
 return {
  get selected(){return selected;},
  get promotions(){return promotions;},
  /** Destination squares to highlight for the selected piece. */
  targets(){return selected&&!promotions.length&&chess()?legal(selected).map(m=>m.to):[];},
  drop(from,to){if(blocked())return;choose(legal(from,to),'drag');},
  click(square){
   if(blocked())return;
   if(selected&&choose(legal(selected,square),'tap'))return;
   beforeSelect?.();
   const c=chess(),p=c.get(square),color=ownColor?ownColor():c.turn();
   selected=p&&p.color===color&&square!==selected?square:null;
   onChange();
  },
  /** Promotion button pressed: play the chosen piece. */
  pick(type,via='tap'){const m=promotions.find(x=>x.promotion===type);if(!m)return false;promotions=[];play(m,via);return true;},
  cancel(){promotions=[];onChange();},
  select(square){selected=square;},
  /** Forget selection and picker (new move, new game, finished). */
  reset(){selected=null;promotions=[];}
 };
}

/** Wire the four promotion buttons (`<prefix>q|r|b|n`) and the cancel button to a move input. */
export function bindPromotionButtons(byId,prefix,cancelId,input){
 for(const type of PROMOTION_TYPES){const b=byId(prefix+type);if(b)b.onclick=()=>input.pick(type);}
 const cancel=byId(cancelId);if(cancel)cancel.onclick=()=>input.cancel();
}
