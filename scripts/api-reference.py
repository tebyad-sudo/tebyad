# Generates the route table in docs/engineering/api-reference.generated.md from the
# NestJS controllers (run: pnpm docs:api). Keep docs and code in sync in every PR.

import re,glob
rows=[]
for f in sorted(glob.glob('src/modules/**/*.ts',recursive=True)):
    src=open(f).read()
    if '@Controller' not in src: continue
    lines=src.split('\n')
    prefix=''; classroles=None; pending_public=False; pending_roles=None; in_class=False
    for i,l in enumerate(lines):
        m=re.match(r"\s*@Controller\((?:'([^']*)')?\)",l)
        if m: prefix=m.group(1) or ''; classroles=None; pending_roles=None; pending_public=False; continue
        m=re.match(r"\s*@Roles\(([^)]*)\)",l)
        if m:
            r=m.group(1).replace("'","")
            # class-level if next non-decorator line is export class
            nxt=next(x for x in lines[i+1:] if not x.strip().startswith('@'))
            if 'class ' in nxt: classroles=r
            else: pending_roles=r
            continue
        if re.match(r"\s*@Public\(\)",l): pending_public=True; continue
        m=re.match(r"\s*@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)",l)
        if m:
            verb=m.group(1).upper(); p=m.group(2) or ''
            path='/api/'+'/'.join(x for x in [prefix,p] if x)
            # look ahead for decorators before method
            j=i+1; pub=pending_public; roles=pending_roles
            while lines[j].strip().startswith('@'):
                if '@Public()' in lines[j]: pub=True
                mm=re.match(r"\s*@Roles\(([^)]*)\)",lines[j])
                if mm: roles=mm.group(1).replace("'","")
                j+=1
            # comment above
            k=i-1; doc=''
            while k>=0 and lines[k].strip().startswith('@'): k-=1
            if lines[k].strip().endswith('*/'):
                kk=k; buf=[]
                while not lines[kk].strip().startswith('/**'): buf.insert(0,lines[kk]); kk-=1
                buf.insert(0,lines[kk])
                doc=' '.join(x.strip().lstrip('/*').strip() for x in buf).replace('*/','').strip()
            access='عمومی' if pub else ('نقش: '+(roles or classroles) if (roles or classroles) else 'ورود')
            mod=f.split('/')[2]
            rows.append((mod,verb,path,access,doc[:140]))
            pending_public=False; pending_roles=None
print('| ماژول | متد | مسیر | دسترسی | توضیح |')
print('|---|---|---|---|---|')
for r in rows: print('| %s | `%s` | `%s` | %s | %s |'%r)
print(f'\n<!-- {len(rows)} routes -->')
