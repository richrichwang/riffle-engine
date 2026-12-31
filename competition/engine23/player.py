"""Bridge for price-aware policies. Only public actions and our own cards cross the API."""
import ctypes as ct
import os
import weakref
from pathlib import Path
from skeleton.actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction
from train22.player import Trained


def history(state):
    entries=[]
    current=state
    while current.previous_state is not None:
        prior=current.previous_state
        if current.street==prior.street and max(current.pips)>max(prior.pips):
            seat=prior.button%2
            street=prior.street-1 if prior.street else 0
            entries.append((street,seat,400-current.stacks[seat]))
        current=prior
    return entries[::-1]


class Priced(Trained):
    def __init__(self,kernel,ids,clustered,field=False):
        name='field' if field else ('priced','clustered','calibrated')[clustered]
        path=Path(os.environ.get('RIFFLE_'+name.upper(),Path(__file__).with_name(name+'.bin')))
        kernel.priced_open.argtypes=[ct.c_char_p,ct.c_int,ct.POINTER(ct.c_uint64)]
        kernel.priced_open.restype=ct.c_void_p
        kernel.priced_close.argtypes=[ct.c_void_p]
        kernel.priced_close.restype=None
        count=ct.c_uint64()
        self.handle=kernel.priced_open(os.fsencode(path),int(clustered),ct.byref(count))
        if not self.handle:
            raise ValueError(f'Invalid or missing {name} policy at {path}')
        self.hands=count.value
        weakref.finalize(self,kernel.priced_close,self.handle)
        # Opt-in: largest call-price gap, in basis points, at which an off-grid
        # wager may follow the nearest trained size. Unset or 0 keeps exact lookups.
        self.near=int(os.environ.get('RIFFLE_TRANSLATE_BP','0'))
        if not 0<=self.near<=5000:
            raise ValueError('RIFFLE_TRANSLATE_BP must be within 0..5000')
        self.translated=0
        self.lookup=kernel.priced_action_near if self.near else kernel.priced_action
        self.lookup.argtypes=[ct.c_void_p,ct.POINTER(ct.c_int),ct.c_int,ct.POINTER(ct.c_int)]+[ct.c_int]*bool(self.near)
        self.lookup.restype=ct.c_int
        self.ids=ids
        self.stats={s:[0,0] for s in (0,2,3,4,5,6)}
        self.skips={'off_tree':0,'unvisited':0}

    def reject(self,message):
        # Exact lookups keep their hard failure. A translated history falls back.
        if not self.near:
            raise ValueError(message)
        self.skips['off_tree']+=1
        return None

    def choose(self,state,seat,rng):
        legal=state.legal_actions()
        if CheckAction in legal and (not state.stacks[seat] or len(legal)==1):
            return CheckAction()
        self.stats[state.street][0]+=1
        log=history(state)
        if len(log)>8:
            self.skips['off_tree']+=1
            return None
        hand=list(state.hands[seat])
        if state.street>=4:
            hand.append(state.board[3-seat])
        if len(hand)!=3 or len(state.board)!=state.street:
            raise ValueError('unexpected public cards')
        cards=[self.ids[c] for c in (*hand,*state.board)]
        paid=[400-x for x in state.stacks]
        request=[state.street,seat,*paid,len(log),*cards,*([0]*(9-len(cards))),
                 *(x for item in log for x in item)]
        out=(ct.c_int*12)()
        row=self.lookup(self.handle,(ct.c_int*len(request))(*request),len(request),out,*([self.near]*bool(self.near)))
        if row==-3:
            raise ValueError('invalid observation')
        if row<0:
            self.skips['off_tree' if row==-1 else 'unvisited']+=1
            return None
        u=rng.random()*65535
        i=0
        while i+1<out[0] and u>=out[5+i]:
            u-=out[5+i]
            i+=1
        code=out[1+i]
        if DiscardAction in legal:
            result=DiscardAction(code)
        elif code==-1:
            result=FoldAction()
        elif code==0:
            result=CheckAction() if CheckAction in legal else CallAction()
        else:
            amount=state.pips[seat]+code-paid[seat]
            lo,hi=state.raise_bounds()
            if not lo<=amount<=hi:
                return self.reject('action outside raise bounds')
            result=RaiseAction(amount)
        if type(result) not in legal:
            return self.reject('illegal policy action')
        self.translated+=out[11]>0
        self.stats[state.street][1]+=1
        return result
