import json,statistics as st
P=[p for _,p in json.load(open('ada_daily.json'))]
N=len(P); r=0.021  # net staking rate per year (estimate)
def summarize(res):
    # res: list of (days, loss_frac_of_loan, yield_frac_of_loan)
    n=len(res); defs=[x for x in res if x[1]>0]
    yrs=sum(x[0] for x in res)/365
    loss=sum(x[1] for x in res); y=sum(x[2] for x in res)
    return dict(n=n, default_pct=100*len(defs)/n, avg_days=sum(x[0] for x in res)/n,
        yield_pa=100*y/yrs, loss_pa=100*loss/yrs, net_pa=100*(y-loss)/yrs,
        worst=100*max(x[1] for x in res), avg_loss_if_default=100*(st.mean(x[1] for x in defs) if defs else 0))
def yld(s,e,R): return r*R*sum(P[t]/P[s] for t in range(s,e))/365
def fixed(R,T,grace=7):
    out=[]
    for s in range(N-T-grace):
        e=s+T+grace
        # borrower walks if collateral worth less than loan at the last moment they can repay
        v=R*P[e]/P[s]
        out.append((e-s, max(0,1-v), yld(s,e,R)))
    return out
def callable_(R,G,notice=14,trig=1.5,check=1,maxd=730):
    out=[]
    for s in range(N-maxd-notice):
        end=None
        for t in range(s+G, s+maxd, check):
            if R*P[t]/P[s] < trig: end=t+notice; break
        if end is None: end=s+maxd; v=R*P[end]/P[s]
        else: v=R*P[end]/P[s]
        out.append((end-s, max(0,1-v), yld(s,end,R)))
    return out
def rolling(R,T=90,notice=14,trig=1.5,maxp=8):
    # auto-renews every T days; lender opts out `notice` days before a period end if collateral < trig x loan
    out=[]
    for s in range(N-T*maxp-7):
        end=s+T*maxp
        for k in range(1,maxp+1):
            d=s+T*k-notice
            if R*P[d]/P[s] < trig: end=s+T*k+7; break
        v=R*P[end]/P[s]
        out.append((end-s, max(0,1-v), yld(s,end,R)))
    return out
def row(name,res):
    m=summarize(res)
    print(f"{name:44} n={m['n']:5} default {m['default_pct']:5.1f}%  avg {m['avg_days']:4.0f}d  yield {m['yield_pa']:5.2f}  loss {m['loss_pa']:5.2f}  NET {m['net_pa']:6.2f} %/yr  worst -{m['worst']:3.0f}%  avg loss if default -{m['avg_loss_if_default']:3.0f}%")
print("FIXED TERM (borrower walks if collateral < loan at deadline)")
for R in (2,2.5,3,4):
    for T in (30,90,180,365,730):
        row(f"fixed {int(R*100)}% {T}d",fixed(R,T))
print("\nOPEN-ENDED, lender calls when collateral < 150% of loan, 14d notice, max 2y")
for R in (2,2.5,3):
    for G in (30,90,180):
        row(f"call {int(R*100)}% guaranteed {G}d, attentive",callable_(R,G))
    row(f"call {int(R*100)}% guaranteed 90d, checks monthly",callable_(R,90,check=30))
    row(f"call {int(R*100)}% g90, notice 30d",callable_(R,90,notice=30))
    row(f"call {int(R*100)}% g90, trigger 200%",callable_(R,90,trig=2.0))
print("\nROLLING 90d auto-renew, lender opts out 14d before period end if collateral < 150%, max 2y")
for R in (2,2.5,3):
    row(f"rolling {int(R*100)}%",rolling(R))
    row(f"rolling {int(R*100)}% trigger 200%",rolling(R,trig=2.0))
print("\nWorst N-day ADA price falls in the data:")
for d in (14,30,90,180,365):
    w=min(P[i+d]/P[i]-1 for i in range(N-d)); 
    q=sorted(P[i+d]/P[i]-1 for i in range(N-d)); 
    print(f" {d:3}d worst {100*w:5.0f}%   1-in-20 {100*q[len(q)//20]:5.0f}%   median {100*q[len(q)//2]:5.0f}%")
