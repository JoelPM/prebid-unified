import urllib.request, json, time, statistics as st, sys
H='https://conversely-actual-moose.edgecompute.app'; S='poorly-winning-redbird.edgecompute.app'; WANT=sys.argv[1]
def call(path, method='POST'):
    t=time.time(); r=urllib.request.urlopen(urllib.request.Request(H+path, method=method, data=b'' if method=='POST' else None), timeout=60)
    b=r.read(); return r, b, (time.time()-t)*1000
def wait():
    for i in range(2000):
        r,_,_=call('/openrtb2/auction?canned=1')
        if r.headers.get('x-build')==WANT: return i
    sys.exit('never saw build '+WANT)
def summ(name, xs):
    xs=sorted(xs); n=len(xs); return f"{name}: n={n} mean={st.mean(xs):.2f} p50={xs[n//2]:.0f} p90={xs[int(n*.9)]:.0f} p99={xs[min(n-1,int(n*.99))]:.0f} max={xs[-1]:.0f}"
print('build seen after', wait(), 'tries')
res={'build':WANT}
for mode,path,n in [('canned','/openrtb2/auction?canned=1',300),('network',f'/openrtb2/auction?stubhost={S}',300)]:
    v=[];wall=[];bids=set();errs=0;stale=0;calls=set()
    while len(v)<n:
        r,b,ms=call(path)
        if r.headers.get('x-build')!=WANT: stale+=1; continue
        d=json.loads(b); v.append(float(r.headers['x-vcpu-ms'])); wall.append(ms); calls.add(r.headers.get('x-backend-calls'))
        bids.add(sum(len(s['bid']) for s in d['seatbid'])); errs+=1 if d['ext'].get('errors') else 0
    print(summ(f'{mode} vCPU ms',v)); print(summ(f'{mode} wall ms (from client)',wall)); print(f'  bids/auction={bids} backend calls={calls} errored={errs} stale-skipped={stale}')
    res[mode]=v
b=[]
while len(b)<5:
    r,body,_=call('/bench?iters=200','GET')
    if r.headers.get('x-build')!=WANT: continue
    p=json.loads(body)['perAuctionVcpuMs']; b.append(p); print(f"bench: first={p[0]} mean(after 10)={st.mean(p[10:]):.2f} total={sum(p)}")
res['bench']=b
json.dump(res, open(f'/private/tmp/claude-501/s/452613422987/scratchpad/res-{WANT}.json','w'))
