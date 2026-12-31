"""Bridge for price-aware policies. Only public actions and our own cards cross the API."""
import ctypes as ct
import os
import weakref
from pathlib import Path
from time import perf_counter_ns
from skeleton.actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction
from train22.player import Trained
from .books import BookMismatch, require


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
    def __init__(self,kernel,ids,clustered,field=False,candidate=False,live=None):
        name='candidate' if candidate else 'field' if field else ('priced','clustered','calibrated')[clustered]
        key='RIFFLE_'+name.upper()
        pin=os.environ.get(key+'_SHA256')
        # A candidate has no default file. It must name its book and digest,
        # because the header cannot tell a signed book from a floored one.
        if candidate and not (os.environ.get(key) and pin):
            raise BookMismatch(f'candidate modes need {key}=<book> and {key}_SHA256=<digest>')
        path=Path(os.environ.get(key,Path(__file__).with_name(name+'.bin')))
        # Fail before opening when the file is not the requested policy.
        self.book=dict(name=name,**require(path,int(clustered),pin,name))
        self.live=live
        if live:
            live.policy(**self.book)
        kernel.priced_open.argtypes=[ct.c_char_p,ct.c_int,ct.POINTER(ct.c_uint64)]
        kernel.priced_open.restype=ct.c_void_p
        kernel.priced_close.argtypes=[ct.c_void_p]
        kernel.priced_close.restype=None
        count=ct.c_uint64()
        self.handle=kernel.priced_open(os.fsencode(path),int(clustered),ct.byref(count))
        if not self.handle:
            raise ValueError(f'Corrupt or unreadable {name} policy at {path}')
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
        if live:
            # Read-only entry points for the audit log, typed independently
            # of the lookup the player uses.
            common=[ct.c_void_p,ct.POINTER(ct.c_int),ct.c_int,ct.POINTER(ct.c_int)]
            self.exact=ct.CFUNCTYPE(ct.c_int,*common)(('priced_action',kernel))
            self.nearest=ct.CFUNCTYPE(ct.c_int,*common,ct.c_int)(('priced_action_near',kernel))

    def reject(self,message,note=None):
        # Exact lookups keep their hard failure. A translated history falls back.
        if not self.near:
            raise ValueError(message)
        self.skips['off_tree']+=1
        if note is not None:
            note['outcome']='rejected'
        return None

    def choose(self,state,seat,rng):
        if self.live is None:
            return self.decide(state,seat,rng,None)
        note={}
        start=perf_counter_ns()
        result=self.decide(state,seat,rng,note)
        elapsed=perf_counter_ns()-start
        if note:
            self.audit(state,seat,note,result,elapsed)
        return result

    def audit(self,state,seat,note,result,elapsed):
        """Describe one finished lookup. Runs after the action is fixed."""
        from .livelog import name
        tree,distance=('off',None)
        request=note.get('request')
        if request is not None:
            scratch=(ct.c_int*12)()
            if self.exact(self.handle,request,len(request),scratch)!=-1:
                tree,distance='on',0
            elif self.nearest(self.handle,request,len(request),scratch,5000)!=-1:
                # Acceptance is monotone in the bound: find the smallest.
                lo,hi=1,5000
                while lo<hi:
                    mid=(lo+hi)//2
                    if self.nearest(self.handle,request,len(request),scratch,mid)!=-1:
                        hi=mid
                    else:
                        lo=mid+1
                distance=lo
        self.live.lookup(state.street,note['outcome'],seat=seat,tree=tree,bound_bp=self.near,
                         distance_bp=distance,accepted=None if tree=='on' else note['outcome']!='off_tree',
                         wagers=len(note['line']),moved=note.get('moved',0),node=note.get('node'),
                         # The public wagers (street, seat, total paid) of a history the tree lacks.
                         line=note['line'] if tree=='off' else None,
                         row=note.get('row'),effective_stack=min(state.stacks),
                         pot=800-sum(state.stacks),due=state.pips[1-seat]-state.pips[seat],
                         proposal=name(result),ns=elapsed)

    def decide(self,state,seat,rng,note):
        legal=state.legal_actions()
        if CheckAction in legal and (not state.stacks[seat] or len(legal)==1):
            return CheckAction()
        self.stats[state.street][0]+=1
        log=history(state)
        if note is not None:
            note.update(outcome='off_tree',line=log)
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
        packed=(ct.c_int*len(request))(*request)
        if note is not None:
            note['request']=packed
        row=self.lookup(self.handle,packed,len(request),out,*([self.near]*bool(self.near)))
        if row==-3:
            raise ValueError('invalid observation')
        if note is not None and row!=-1:
            moved=out[11] if self.near else 0
            note.update(node=out[9],row=out[10],moved=moved,
                        outcome=('translated' if moved else 'exact')+('_unvisited' if row<0 else ''))
            if note['outcome']=='exact_unvisited':
                note['outcome']='unvisited'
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
                return self.reject('action outside raise bounds',note)
            result=RaiseAction(amount)
        if type(result) not in legal:
            return self.reject('illegal policy action',note)
        self.translated+=out[11]>0
        self.stats[state.street][1]+=1
        return result
