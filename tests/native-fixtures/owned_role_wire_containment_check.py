import hashlib,json,os,re,stat,subprocess,sys,time,threading
from pathlib import Path
stage='private proof path'
def need(v):
    if not v: raise ValueError('refused')
def plain(p, file=False):
    p=Path(p)
    s=p.lstat()
    need(not p.is_symlink() and not (getattr(s,'st_file_attributes',0) & 0x400))
    need(stat.S_ISREG(s.st_mode) if file else stat.S_ISDIR(s.st_mode))
    return p
def physical(value,file=False):
    need(isinstance(value,str) and value and not any(x in ('.','..') for x in value.replace('\\','/').split('/')))
    p=Path(value)
    need(p.is_absolute())
    plain(p,file)
    for parent in p.parents:
        plain(parent)
    need(str(p.resolve(strict=True))==str(p))
    return p
def git(*args):
    return subprocess.check_output(['git',*args],stderr=subprocess.DEVNULL)
def clean_path_set(raw):
    return {x.decode('utf-8',errors='strict') for x in raw.split(b'\0') if x}
def blob(data):
    return hashlib.sha1(('blob '+str(len(data))+'\0').encode('ascii')+data).hexdigest()
def canonical_blob(p,expected,rel,max_bytes=4*1024*1024):
    path=physical(str(p),True)
    need(path.stat().st_size<=max_bytes)
    raw=path.read_bytes()
    if blob(raw)!=expected:
        normalized=raw.replace(b'\r\n',b'\n')
        need(raw!=normalized and b'\r' not in normalized and b'\0' not in normalized and blob(normalized)==expected)
        if rel is not None:
            # Exact Git checkout normalization, never an arbitrary
            # transform or claim of raw byte equality.
            need(git('hash-object','--path='+rel,rel).decode().strip()==expected)
def absent(path):
    try: path.lstat()
    except FileNotFoundError: return
    raise ValueError('unexpected path')
def file_receipt(path):
    path=physical(str(path),True)
    before=path.stat()
    need(0<before.st_size<=512*1024*1024)
    hasher=hashlib.sha256()
    count=0
    ident=lambda st:(st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns)
    with path.open('rb') as stream:
        need(ident(os.fstat(stream.fileno()))==ident(before))
        for block in iter(lambda:stream.read(1024*1024),b''):
            count+=len(block)
            need(count<=512*1024*1024)
            hasher.update(block)
        need(ident(os.fstat(stream.fileno()))==ident(before))
    after=physical(str(path),True).stat()
    need(count==before.st_size and ident(before)==ident(after))
    return {'path':str(path),'identity':list(ident(after)),'sha256':hasher.hexdigest()}
source_sha=os.environ.get('MANUS_PUBLIC_OPEN_VERIFIED_SHA','')
pins={".github/scripts/public-native-build-env.sh":"5f2503874acf402ff3cb28486be2d8feb765b2a3","src-tauri/Cargo.toml":"7fcb0e106b56c6582195d913ab1f81991d0f4386","src-tauri/Cargo.lock":"617ecf545a0e3a9ffdf0eeefafeb50d0fcd2cb69","src-tauri/windows-window-preview/Cargo.toml":"f96b659a351a968550b6d8a44b80ef4318cccc58","src-tauri/windows-window-preview/src/lib.rs":"3bc8da68c459e24b3a7f1bcfea5d7447120cb510","src-tauri/windows-window-preview/src/picker.rs":"4b92f1070e63661b992ed63900b1d859f8b1d4f3","src-tauri/windows-window-preview/src/picker_receipt.rs":"7d1e978a21ed0cb4b8493d7bfb740fabd6625732","tests/native-fixtures/owned_marker_target_a.cs":"2a1b5c451f9587f48623b8f60da36eda8eb5f113","src-tauri/windows-window-preview/src/selected_process.rs":"587cff6e604ff1b8614fab90fb19f63ba0abdffa","src-tauri/windows-window-preview/src/gate.rs":"91e7dac30b0318c34f532521f9904c8b5b58af91","src-tauri/windows-window-preview/src/picker_layout.rs":"e08b10bdf0bea6f61d1880efedbe4a65142ffcbd","src-tauri/windows-window-preview/src/freefall_mapping.rs":"a31544d8b5d189f8330f66ddf4cd58c27395ecf3","src-tauri/windows-window-preview/src/freefall_sample.rs":"e906f7abcc9b94aeb447a5719f6482a2364f85f7","src-tauri/src/native_window_preview.rs":"8a3839f25aada26b651aff28bf6aa0ab06a09743","src-tauri/src/main.rs":"4111b510275396c082894690ee6ec1ea93cd7dd0","src-tauri/build.rs":"0aa796146fe8e1d8786a307426e35358458afaf2","src-tauri/capabilities/default.json":"5c0f3b68303e478f4fc1afdffd7d94f88d8e0182","src-tauri/tauri.conf.json":"b4303cc741c4a063619fb785e361cb047bc51bb2","src-tauri/gen/schemas/acl-manifests.json":"43da9ef60645a86b7c8ba013862edba31d1acba7","src-tauri/gen/schemas/capabilities.json":"87ddae222f7234be4f0b7631e62150ae5229316a","src-tauri/gen/schemas/desktop-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","src-tauri/gen/schemas/windows-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","package.json":"a6a81d0242fa1768e7e0128691d0e47aab37d913","package-lock.json":"2a89ba7d18705711d0d015e06a2a7781526d72dd","public/licenses/freefall-mit.txt":"87ad63f884afba7ccea1ef3dade5e8a0885d172f","public/licenses/windows-capture-2.0.1-mit.txt":"fd167720fc509e563d560565a1a712111d4ccf75","tests/native-fixtures/owned_role_wire.cs":"4b8b9c9773eb03822f66dfeaf6f253731e6b4080","tests/native-fixtures/owned_role_wire_pure_cases.cs":"15bc5f60da5b85d1661ba88a9c28468e1a197b3b","tests/native-fixtures/owned_role_wire_pure_runner.cs":"e3122b6057c94acd4e27856334ed1e896cd00cb3","tests/native-fixtures/owned_role_wire_containment_inner.cs":"11f9ff9834983e3f8db54eaeedca706b3c733755","tests/native-fixtures/owned_role_wire_containment_outer.cs":"b696c9e458348009c11cebee16cb295ac1e92f0b","tests/native-fixtures/owned_role_wire_containment_trust.ps1":"82136aa598594580026e9fde744d8c95a750c66b"}
def source_inventory():
    need(re.fullmatch(r'[0-9a-f]{40}',source_sha) and git('rev-parse','HEAD').decode().strip()==source_sha)
    # Shallow checkout still contains the actual commit's parent record.
    raw_commit=git('cat-file','-p','HEAD').split(b'\n\n',1)[0]
    need([x for x in raw_commit.splitlines() if x.startswith(b'parent ')]==[b'parent 29ee415be3427d57f9bd9b1c5dfcc2130559e805'])
    need(all(rec.startswith(b'H ') for rec in git('ls-files','-v','-z').split(b'\0') if rec))
    need(not git('diff','--cached','--name-only','-z','HEAD','--'))
    need(not git('diff','--name-only','--no-renames','-z','HEAD','--'))
    expected={}
    index={}
    for raw in git('ls-tree','-r','-z','HEAD').split(b'\0'):
        if not raw: continue
        m=re.fullmatch(rb'100644 blob ([0-9a-f]{40})\t(.+)',raw)
        need(m is not None)
        rel=m[2].decode('utf-8','strict')
        need(rel not in expected and not any(part in ('','.','..') for part in rel.split('/')) and '\\' not in rel and ':' not in rel)
        expected[rel]=m[1].decode()
    for raw in git('ls-files','--stage','-z').split(b'\0'):
        if not raw: continue
        m=re.fullmatch(rb'100644 ([0-9a-f]{40}) 0\t(.+)',raw)
        need(m is not None)
        rel=m[2].decode('utf-8','strict')
        need(rel not in index)
        index[rel]=m[1].decode()
    need(len(expected)==827 and index==expected and len({p.casefold() for p in expected})==827)
    need(all(expected.get(p)==b for p,b in pins.items()))
    # Parent checkout already matched verified tree and workflow before sanitizer.
    # The forwarded exact Git commit ID binds both identities on every recheck.
    need(expected.get('.github/workflows/manus-owned-wgc-stage-b1-29ee415b-containment-receipt-r5.yml')==git('rev-parse','HEAD:.github/workflows/manus-owned-wgc-stage-b1-29ee415b-containment-receipt-r5.yml').decode().strip())
    # The source-scope job and fixed bootstrap independently pin this exact check script.
    # Avoid a self-referential embedded hash; the complete Git tree and exact
    # tracked file identity are rechecked here before and after execution.
    need(expected.get('tests/native-fixtures/owned_role_wire_containment_check.py')==git('rev-parse','HEAD:tests/native-fixtures/owned_role_wire_containment_check.py').decode().strip())
    need(re.fullmatch(r'[0-9a-f]{40}',git('rev-parse','HEAD^{tree}').decode().strip()))
    for rel,b in expected.items(): canonical_blob(repo.joinpath(*rel.split('/')),b,rel)
    # Bounded physical traversal of tracked parent directories. No scan of
    # the Git object database or any compiler output tree.
    children={'':{}}
    def add(rel,leaf):
        parts=rel.split('/')
        need(0<len(parts)<=32 and not any(p in ('','.','..') or '\\' in p or ':' in p for p in parts))
        for i,name in enumerate(parts):
            parent='/'.join(parts[:i])
            kind='directory' if i<len(parts)-1 else leaf
            entries=children.setdefault(parent,{})
            if name in entries: need(entries[name]==kind)
            else: entries[name]=kind
            if kind=='directory': children.setdefault('/'.join(parts[:i+1]),{})
    for rel in expected: add(rel,'file')
    add('.git','opaque')
    need(1<=len(children)<=2048 and sum(len(v) for v in children.values())<=4096)
    for rel,entries in children.items():
        directory=repo if rel=='' else repo.joinpath(*rel.split('/'))
        need(physical(str(directory)).is_relative_to(repo))
        need(len(entries)==len({n.casefold() for n in entries}))
        seen=set()
        with os.scandir(directory) as stream:
            for entry in stream:
                need(len(seen)<len(entries) and entry.name in entries and entry.name not in seen)
                need(physical(str(directory/entry.name),entries[entry.name]=='file').is_relative_to(repo))
                seen.add(entry.name)
        required={n for n,k in entries.items() if k!='optional-opaque'}
        need(required<=seen<=set(entries))
    # Only one private output directory, never source/build roots.
    for p in (repo/'node_modules',repo/'dist',repo/'src-tauri'/'target',repo/'src-tauri'/'windows-window-preview'/'target',repo/'src-tauri'/'windows-window-preview'/'Cargo.lock'):
        absent(p)

def pe(file):
    # Fixed x64 managed Windows-subsystem no-UI EXE, PE/CLI and metadata proof only.
    import struct
    path=physical(str(file),True)
    size=path.stat().st_size
    need(64<=size<=16*1024*1024)
    with path.open('rb') as f:
        def read(off,n):
            need(type(off) is int and type(n) is int and 0<=off<=size and 0<=n<=4096 and off+n<=size)
            f.seek(off); data=f.read(n); need(len(data)==n); return data
        def u16(off): return struct.unpack('<H',read(off,2))[0]
        def u32(off): return struct.unpack('<I',read(off,4))[0]
        def u64(off): return struct.unpack('<Q',read(off,8))[0]
        need(read(0,2)==b'MZ')
        h=u32(0x3c)
        need(64<=h<=min(size-24,16*1024*1024) and read(h,4)==b'PE\0\0' and u16(h+4)==0x8664)
        n,optsize,chars=u16(h+6),u16(h+20),u16(h+22)
        opt=h+24
        need(1<=n<=96 and 112+15*8<=optsize<=1024 and u16(opt)==0x20b and not (chars&0x2000) and bool(chars&0x0002))
        need(u16(opt+68)==2 and u32(opt+108)>=15)
        section=opt+optsize
        need(section+n*40<=size)
        cli,clisize=u32(opt+112+14*8),u32(opt+116+14*8)
        need(cli!=0 and 72<=clisize<=4096)
        def rva_to_raw(rva,length):
            need(rva!=0 and 0<length<=size and rva+length<=0x100000000)
            matches=[]
            for i in range(n):
                pos=section+i*40
                va,rs,raw=u32(pos+12),u32(pos+16),u32(pos+20)
                if va<=rva and rva-va+length<=rs:
                    off=raw+rva-va
                    need(raw!=0 and off+length<=size); matches.append(off)
            need(len(matches)==1); return matches[0]
        ch=rva_to_raw(cli,72)
        need(72<=u32(ch)<=clisize)
        mrva,msize=u32(ch+8),u32(ch+12)
        flags,entry=u32(ch+16),u32(ch+20)
        # Exactly IL-only, no 32-bit-required/preferred or native entry.
        need(flags==1 and (entry&0xff000000)==0x06000000 and (entry&0xffffff)!=0)
        m=rva_to_raw(mrva,msize)
        need(msize>=24 and read(m,4)==b'BSJB')
        end=m+msize
        verlen=u32(m+12)
        need(0<verlen<=256 and m+16+((verlen+3)&~3)+4<=end)
        cursor=m+16+((verlen+3)&~3)
        need(u16(cursor)==0)
        streams=u16(cursor+2); cursor+=4
        need(1<=streams<=8)
        spans={}
        for _ in range(streams):
            need(cursor+9<=end)
            off,length=u32(cursor),u32(cursor+4)
            start=cursor+8
            name=b''
            for k in range(32):
                need(start+k<end)
                char=read(start+k,1)
                if char==b'\0': break
                name+=char
            else: need(False)
            need(name and name not in spans and name in (b'#~',b'#Strings',b'#US',b'#GUID',b'#Blob',b'#-'))
            need(0<length<=msize and off+length<=msize)
            spans[name]=(m+off,length)
            cursor=start+((len(name)+1+3)&~3)
            need(cursor<=end)
        bounds=sorted((a,a+b) for a,b in spans.values())
        need(all(a>=cursor and b<=end for a,b in bounds) and all(bounds[i][1]<=bounds[i+1][0] for i in range(len(bounds)-1)))
        need(b'#~' in spans and b'#-' not in spans)
        t,tsize=spans[b'#~']; need(tsize>=24)
        valid=u64(t+8)
        need(valid&(1<<6))
        tables=[i for i in range(64) if valid&(1<<i)]
        need(24+4*len(tables)<=tsize)
        methodRows=u32(t+24+4*tables.index(6))
        need(0<(entry&0xffffff)<=methodRows)
    return entry
def compile_csharp():
    global stage
    stage='fixed Microsoft C# compiler and reference-pack physical provenance'
    # Same fixed system compiler/reference paths and private actual source
    # preflight as R1. No alternate compiler, download or trust relaxation.
    system=os.environ.get('SystemRoot') or os.environ.get('SYSTEMROOT') or os.environ.get('WINDIR')
    program=os.environ.get('ProgramFiles(x86)') or os.environ.get('PROGRAMFILES(X86)')
    sysroot=physical(system)
    x86=physical(program)
    csc=physical(str(sysroot/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe'),True)
    ps=physical(str(sysroot/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),True)
    refs=physical(str(x86/'Reference Assemblies'/'Microsoft'/'Framework'/'.NETFramework'/'v4.8'))
    names=('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll')
    inputs=[physical(str(refs/name),True) for name in names]
    before=[file_receipt(p) for p in [csc,ps,*inputs]]
    source_paths=('tests/native-fixtures/owned_role_wire.cs','tests/native-fixtures/owned_role_wire_containment_inner.cs','tests/native-fixtures/owned_role_wire_containment_outer.cs')
    srcs=[physical(str(repo.joinpath(*rel.split('/'))),True) for rel in source_paths]
    for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
    source_before=[file_receipt(src) for src in srcs]
    work=proof/'csharp'
    work.mkdir(mode=0o700)
    physical(str(work))
    script=physical(str(proof/'verify-csharp-trust.ps1'),True)
    need(0<script.stat().st_size<=16384 and hashlib.sha256(script.read_bytes()).hexdigest()=='7c1c28642abe08ee5f09e109aa97838cfb8cd7d5e8c4ba1cc8acda565dba4fa3')
    script_before=file_receipt(script)
    allowed={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','refused.receipt','owned-role-wire-containment.exe'}
    def inventory():
        names=set()
        with os.scandir(work) as stream:
            for entry in stream:
                need(len(names)<len(allowed) and entry.name in allowed and entry.name not in names)
                path=physical(str(work/entry.name),True)
                need(path.is_relative_to(work))
                names.add(entry.name)
        return names
    def marker(name,value):
        if name not in inventory(): return False
        p=physical(str(work/name),True)
        expected=value.encode('ascii')+b'\n'
        return p.stat().st_size==len(expected) and p.read_bytes()==expected
    def bounded_log(name,max_bytes):
        p=physical(str(proof/name),True)
        # Output is never a success token. Only the exact private receipt
        # and actual exit code can pass; do not decode or print raw logs.
        need(p.stat().st_size<=max_bytes)
    def unchanged_inputs():
        need([file_receipt(p) for p in [csc,ps,*inputs]]==before)
        need(file_receipt(script)==script_before)
        for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
        need([file_receipt(src) for src in srcs]==source_before)

    def compiler_failure_receipt(rc):
        # Diagnostics are informative only. The original nonzero stage still
        # fails. Never emit a log, a path, a message or an arbitrary number.
        receipt={'status':'nonzero','exit_code':rc if type(rc) is int and 1<=rc<=255 else None,
                'diagnostic_state':'unavailable','codes':[]}
        try:
            unchanged_inputs()
            path=physical(str(proof/'compiler.log'),True)
            before=path.stat()
            ident=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
            if not 0<before.st_size<=65536: return receipt
            with path.open('rb') as stream:
                if ident(os.fstat(stream.fileno()))!=ident(before): return receipt
                raw=stream.read(65537)
                if ident(os.fstat(stream.fileno()))!=ident(before): return receipt
            if (len(raw)!=before.st_size or physical(str(path),True)!=path
                    or ident(path.stat())!=ident(before)): return receipt
            normalized=raw.replace(b'\r\n',b'\n')
            if b'\r' in normalized or b'\0' in normalized: return receipt
            lines=normalized.split(b'\n')
            if len(lines)>512 or any(len(line)>16384 for line in lines): return receipt
            # Accept only an anchored C# diagnostic header, optionally prefixed
            # by the exact known fixture path/name and bounded numeric location,
            # or the fixed compiler-level label. No substring scans of messages.
            labels=tuple(label.encode('ascii') for src in srcs for label in (str(src),str(src).replace('\\','/'),src.name))
            source_prefix=rb'(?:'+b'|'.join(re.escape(label) for label in labels)+rb')\([1-9][0-9]{0,3},[1-9][0-9]{0,3}\):[ \t]+'
            header=re.compile(rb'^(?:'+source_prefix+rb'|CSC[ \t]+:[ \t]+)?(?:error|warning)[ \t]+(CS[0-9]{4}):(?:[ \t]|$)',re.IGNORECASE)
            allowed=frozenset((
                b'CS0006',b'CS0012',b'CS0103',b'CS0108',b'CS0109',b'CS0114',b'CS0115',
                b'CS0117',b'CS0120',b'CS0122',b'CS0162',b'CS0168',b'CS0219',b'CS0246',
                b'CS0266',b'CS0414',b'CS0518',b'CS0618',b'CS0649',b'CS1001',b'CS1002',
                b'CS1003',b'CS1010',b'CS1026',b'CS1061',b'CS1501',b'CS1502',b'CS1503',
                b'CS1513',b'CS1514',b'CS1525',b'CS1617',b'CS1684',b'CS1685',b'CS1705',
                b'CS2001',b'CS2007',b'CS2008'))
            codes=set()
            rows=0
            unknown=False
            for line in lines:
                match=header.match(line)
                if match is None: continue
                rows+=1
                if rows>8:
                    receipt['diagnostic_state']='overflow'
                    return receipt
                code=match.group(1).upper()
                if code not in allowed:
                    unknown=True
                    continue
                codes.add(code)
            if codes:
                receipt['codes']=[code.decode('ascii') for code in sorted(codes)]
                receipt['diagnostic_state']='recognized-partial' if unknown else 'recognized-only'
            elif unknown:
                receipt['diagnostic_state']='unclassified'
            # Recognized-only describes only these matched headers, not an
            # exhaustive diagnosis. Unknown output remains unavailable.
        except Exception:
            return {'status':'nonzero','exit_code':receipt['exit_code'],
                    'diagnostic_state':'unavailable','codes':[]}
        return receipt

    need(not inventory())
    stage='fixed Windows PowerShell parser process or bounded receipt'
    parser_command="$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest; function Need([bool]$Value) { if (-not $Value) { throw 'refused' } }; try { $work=(Get-Location).ProviderPath; Need ($env:MANUS_WGC_PARSE_RECEIPT -ceq (Join-Path $work 'parser.receipt')); Need ($env:MANUS_WGC_PARSE_SCRIPT -ceq (Join-Path (Split-Path -Parent $work) 'verify-csharp-trust.ps1')); $tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($env:MANUS_WGC_PARSE_SCRIPT,[ref]$tokens,[ref]$errors); $refused=($null -ne $errors -and $errors.Count -ne 0); $token='PARSER_OK'; if ($refused) { $token='PARSER_REFUSED' }; $bytes=[Text.Encoding]::ASCII.GetBytes($token+[char]10); $file=[IO.File]::Open($env:MANUS_WGC_PARSE_RECEIPT,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); try { $file.Write($bytes,0,$bytes.Length); $file.Flush() } finally { $file.Dispose() }; if ($refused) { exit 2 }; exit 0 } catch { exit 5 }"
    parser_env=dict(os.environ)
    need('MANUS_WGC_PARSE_SCRIPT' not in parser_env and 'MANUS_WGC_PARSE_RECEIPT' not in parser_env)
    parser_env['MANUS_WGC_PARSE_SCRIPT']=str(script)
    parser_env['MANUS_WGC_PARSE_RECEIPT']=str(work/'parser.receipt')
    with (proof/'parser.log').open('xb') as log:
        parsed=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',parser_command],
                              cwd=work,stdout=log,stderr=subprocess.STDOUT,env=parser_env,timeout=60)
    bounded_log('parser.log',16384)
    # This native parser has only parsed the exact .ps1 as AST; its fixed
    # command never evaluates, dot-sources or invokes that script.
    if parsed.returncode==2 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_REFUSED'):
        stage='fixed signed-reference trust script rejected by native PowerShell parser'
        need(False)
    need(parsed.returncode==0 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_OK'))
    unchanged_inputs()
    print('PASS: native PowerShell parser accepted exact fixed trust script; body not invoked by parser.')

    stage='fixed trust script process or bounded pre-entry receipt'
    with (proof/'trust.log').open('xb') as log:
        # Ordinary -File with no change to execution policy, no script
        # bypass, no Add-Type and no compiler invocation in this wrapper.
        trusted=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-File',str(script),
                                str(csc),str(refs),str(srcs[0]),str(srcs[1]),str(srcs[2]),str(work)],
                               cwd=work,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    bounded_log('trust.log',16384)
    names=inventory()
    need(marker('parser.receipt','PARSER_OK'))
    if not marker('entry.receipt','TRUST_WRAPPER_ENTERED'):
        stage='fixed trust script pre-entry typed receipt absent or invalid; no compiler'
        need(False)
    stage='fixed trust wrapper typed scope or provenance receipt'
    if trusted.returncode==3 and names=={'parser.receipt','entry.receipt','refused.receipt'} and marker('refused.receipt','TRUST_SCOPE_REFUSED'):
        stage='fixed C# scope refused before compiler'
        need(False)
    if trusted.returncode==4 and names=={'parser.receipt','entry.receipt','scope.receipt','refused.receipt'} and marker('scope.receipt','TRUST_SCOPE_OK') and marker('refused.receipt','TRUST_PROVENANCE_REFUSED'):
        stage='fixed C# compiler/reference Authenticode provenance refused before compiler'
        need(False)
    need(trusted.returncode==0 and names=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt'} and marker('scope.receipt','TRUST_SCOPE_OK') and marker('trust.receipt','TRUST_PROVENANCE_OK'))
    unchanged_inputs()
    print('PASS: exact fixed compiler and reference signatures verified; compiler not yet invoked.')

    stage='direct fixed absolute C# compiler process'
    output=work/'owned-role-wire-containment.exe'
    need(not output.exists())
    # Same signed compiler and exact six references; fixed wire, inner and outer only.
    # Explicit managed no-UI entry, no pure runner, marker or Rust executable.
    args=[str(csc),'/noconfig','/nostdlib+','/target:winexe','/platform:x64','/main:Manus.OwnedMarkerDiagnostic.OwnedNoUiContainmentDraft','/optimize+','/warnaserror+','/out:'+str(output)]
    args+=['/reference:'+str(ref) for ref in inputs]
    args.extend(str(src) for src in srcs)
    with (proof/'compiler.log').open('xb') as log:
        result=subprocess.run(args,cwd=work,stdout=log,stderr=subprocess.STDOUT,timeout=120)
    bounded_log('compiler.log',1024*1024)
    if result.returncode!=0:
        stage='actual direct fixed C# compiler returned nonzero'
        print('C# compiler failure receipt: '+json.dumps(compiler_failure_receipt(result.returncode),sort_keys=True,separators=(',',':')),flush=True)
        need(False)
    stage='direct fixed C# compiled Windows-subsystem PE and managed entry proof'
    need(inventory()=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-role-wire-containment.exe'})
    need(marker('parser.receipt','PARSER_OK') and marker('entry.receipt','TRUST_WRAPPER_ENTERED') and marker('scope.receipt','TRUST_SCOPE_OK') and marker('trust.receipt','TRUST_PROVENANCE_OK'))
    unchanged_inputs()
    physical(str(output),True)
    entry=pe(output)
    exact_output=file_receipt(output)
    need(file_receipt(output)==exact_output)
    unchanged_inputs()
    return output,exact_output,entry,work,sysroot,unchanged_inputs,inventory
# PROPOSED SOURCE-ONLY fixed external Windows hosted containment verifier.
# Intended to be embedded verbatim in the exact reviewed diagnostic workflow's
# private Python source after compiler/trust/PE/file/source helpers. No run.
# No generic executable or role argument, remote service, screen or input.
def run_fixed_containment(output,identity,entry,work,sysroot,unchanged_inputs,inventory):
    global stage
    import ctypes as C
    import base64
    from ctypes import wintypes as W
    stage='fixed private containment host scope'
    expected_names={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-role-wire-containment.exe'}
    need(inventory()==expected_names and physical(str(output),True)==work/'owned-role-wire-containment.exe')
    need(file_receipt(output)==identity and pe(output)==entry)
    unchanged_inputs();source_inventory()
    need(os.name=='nt' and C.sizeof(C.c_void_p)==8 and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4
         and C.sizeof(W.WORD)==2 and C.sizeof(C.c_size_t)==8 and C.sizeof(C.c_wchar)==2)
    # Fixed OS KnownDLL resolved through the System32-only loader search.
    # No arbitrary DLL/name/path is supplied by the wire, argv, or environment.
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;SIZE=C.c_size_t;PVOID=C.c_void_p
    class FileTime(C.Structure):
        _fields_=[('low',DWORD),('high',DWORD)]
    class Security(C.Structure):
        _fields_=[('length',DWORD),('descriptor',PVOID),('inherit',BOOL)]
    class Basic(C.Structure):
        _fields_=[('processTime',C.c_int64),('jobTime',C.c_int64),('flags',DWORD),
                  ('minSet',SIZE),('maxSet',SIZE),('activeLimit',DWORD),('affinity',SIZE),
                  ('priority',DWORD),('scheduling',DWORD)]
    class Io(C.Structure):
        _fields_=[(name,C.c_uint64) for name in ('readOps','writeOps','otherOps','readBytes','writeBytes','otherBytes')]
    class Extended(C.Structure):
        _fields_=[('basic',Basic),('io',Io),('processMemory',SIZE),('jobMemory',SIZE),
                  ('peakProcess',SIZE),('peakJob',SIZE)]
    class Accounting(C.Structure):
        _fields_=[('totalUser',C.c_int64),('totalKernel',C.c_int64),('periodUser',C.c_int64),
                  ('periodKernel',C.c_int64),('faults',DWORD),('total',DWORD),('active',DWORD),('terminated',DWORD)]
    class Startup(C.Structure):
        _fields_=[('size',DWORD),('reserved',PVOID),('desktop',PVOID),('title',PVOID),
                  ('x',DWORD),('y',DWORD),('width',DWORD),('height',DWORD),('xchars',DWORD),('ychars',DWORD),
                  ('fill',DWORD),('flags',DWORD),('show',W.WORD),('reservedBytes',W.WORD),
                  ('reserved2',PVOID),('stdin',HANDLE),('stdout',HANDLE),('stderr',HANDLE)]
    class StartupEx(C.Structure):
        _fields_=[('info',Startup),('attributes',PVOID)]
    class ProcessInfo(C.Structure):
        _fields_=[('process',HANDLE),('thread',HANDLE),('pid',DWORD),('tid',DWORD)]
    need(tuple(C.sizeof(x) for x in (FileTime,Security,Basic,Io,Extended,Accounting,Startup,StartupEx,ProcessInfo))==
         (8,24,64,48,144,48,104,112,24))
    # Pin every field offset, not merely the total sizes. These are the
    # Win64 natural-alignment layouts of the exact documented structures.
    layouts=((FileTime,(0,4)),(Security,(0,8,16)),(Basic,(0,8,16,24,32,40,48,56,60)),
             (Io,(0,8,16,24,32,40)),(Extended,(0,64,112,120,128,136)),
             (Accounting,(0,8,16,24,32,36,40,44)),
             (Startup,(0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96)),
             (StartupEx,(0,104)),(ProcessInfo,(0,8,16,20)))
    need(all(tuple(getattr(struct,name).offset for name,_ in struct._fields_)==offsets
             for struct,offsets in layouts))
    # Only these exact documented Win32 symbols; local helper never sees a
    # user/record-provided name, path, process, handle or operation.
    def bind(name,rest,args):
        fn=getattr(kernel,name);fn.restype=rest;fn.argtypes=args;return fn
    create_job=bind('CreateJobObjectW',HANDLE,[PVOID,W.LPCWSTR])
    set_job=bind('SetInformationJobObject',BOOL,[HANDLE,C.c_int,PVOID,DWORD])
    query_job=bind('QueryInformationJobObject',BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    in_job=bind('IsProcessInJob',BOOL,[HANDLE,HANDLE,C.POINTER(BOOL)])
    terminate_job=bind('TerminateJobObject',BOOL,[HANDLE,DWORD])
    create_pipe=bind('CreatePipe',BOOL,[C.POINTER(HANDLE),C.POINTER(HANDLE),C.POINTER(Security),DWORD])
    set_handle=bind('SetHandleInformation',BOOL,[HANDLE,DWORD,DWORD])
    get_handle=bind('GetHandleInformation',BOOL,[HANDLE,C.POINTER(DWORD)])
    pipe_type=bind('GetFileType',DWORD,[HANDLE])
    read_file=bind('ReadFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    init_attrs=bind('InitializeProcThreadAttributeList',BOOL,[PVOID,DWORD,DWORD,C.POINTER(SIZE)])
    update_attr=bind('UpdateProcThreadAttribute',BOOL,[PVOID,DWORD,SIZE,PVOID,SIZE,PVOID,PVOID])
    delete_attrs=bind('DeleteProcThreadAttributeList',None,[PVOID])
    create_process=bind('CreateProcessW',BOOL,[W.LPCWSTR,W.LPWSTR,PVOID,PVOID,BOOL,DWORD,PVOID,W.LPCWSTR,
                                               C.POINTER(StartupEx),C.POINTER(ProcessInfo)])
    resume_thread=bind('ResumeThread',DWORD,[HANDLE])
    wait_one=bind('WaitForSingleObject',DWORD,[HANDLE,DWORD])
    process_id=bind('GetProcessId',DWORD,[HANDLE])
    thread_id=bind('GetThreadId',DWORD,[HANDLE])
    thread_process_id=bind('GetProcessIdOfThread',DWORD,[HANDLE])
    process_times=bind('GetProcessTimes',BOOL,[HANDLE,C.POINTER(FileTime),C.POINTER(FileTime),
                                             C.POINTER(FileTime),C.POINTER(FileTime)])
    exit_code=bind('GetExitCodeProcess',BOOL,[HANDLE,C.POINTER(DWORD)])
    image_name=bind('QueryFullProcessImageNameW',BOOL,[HANDLE,DWORD,W.LPWSTR,C.POINTER(DWORD)])
    close_handle=bind('CloseHandle',BOOL,[HANDLE])
    ZERO=0;TIMEOUT=258;INHERIT=1;PIPE=3;BROKEN=109
    LIMITS=0x2000|0x0008 # KILL_ON_JOB_CLOSE + ACTIVE_PROCESS_LIMIT only, no breakaway
    EXPIRY=0xB301;CLEANUP=0xB302
    # Host mask only: job kill, unknown launch, root process signal,
    # root thread signal, job counts, watchdog join, handle release, readers.
    # Distinct from the fixture's public inner/outer masks (1..127).
    HOST_JOB=1;HOST_LAUNCH=2;HOST_PROCESS=4;HOST_THREAD=8
    HOST_COUNTS=16;HOST_WATCH=32;HOST_CLOSE=64;HOST_READERS=128
    book={}
    cleanup_mask=0
    launch_attempted=False;launch_returned=False;launch_originals=False;accepted=False
    watchdog=None;job=None;stop=threading.Event();watch_state={}
    readers=[];read_state={}
    recorded_refusal=None;fixture_trace=None;failure_stage='fixed private containment host scope'
    # Failure-only diagnostics, not acceptance predicates or new OS calls.
    # Every accounting phase corresponds to one pre-existing counts call.
    accounting_receipts={}
    accounting_expectations={
        'initial':(0,0,0),'suspended':(1,1,1),'complete':(4,4,0),
        'cleanup_returned':(1,4,0),'cleanup_no_launch':(0,0,0),
    }
    deadline=time.monotonic()+45
    def valid(h):
        return type(h) is int and 0<h<2**63
    def adopt(name,h):
        need(name not in book and valid(h) and h not in book.values())
        book[name]=h
        return h
    def release(name):
        nonlocal cleanup_mask
        h=book.pop(name,None)
        if h is not None:
            # Never retry a numeric handle if close result is unknown.
            try:
                if not close_handle(h):cleanup_mask|=HOST_CLOSE
            except Exception:
                cleanup_mask|=HOST_CLOSE
    def make_pipe(read_name,write_name,child_reads):
        nonlocal cleanup_mask
        read=HANDLE();write=HANDLE()
        sa=Security();sa.length=C.sizeof(Security);sa.inherit=True
        # Failed CreatePipe outputs are indeterminate. Do not inspect,
        # adopt, use or close either numeric output unless the call succeeds.
        try:
            ok=create_pipe(C.byref(read),C.byref(write),C.byref(sa),4096)
        except Exception:
            cleanup_mask|=HOST_CLOSE
            raise
        if not ok:
            cleanup_mask|=HOST_CLOSE
            need(False)
        try:
            need(valid(read.value) and valid(write.value) and read.value!=write.value)
            adopt(read_name,read.value);adopt(write_name,write.value)
        except Exception:
            cleanup_mask|=HOST_CLOSE
            raise
        parent=write.value if child_reads else read.value
        child=read.value if child_reads else write.value
        need(set_handle(parent,INHERIT,0))
        a=DWORD();b=DWORD()
        need(get_handle(parent,C.byref(a)) and get_handle(child,C.byref(b))
             and not a.value&INHERIT and b.value&INHERIT==INHERIT
             and pipe_type(parent)==PIPE and pipe_type(child)==PIPE)
    def handle_identity():
        p=book['process'];t=book['thread']
        pid=process_id(p);tid=thread_id(t)
        created=FileTime();exited=FileTime();kernelTime=FileTime();user=FileTime()
        need(pid!=0 and tid!=0 and thread_process_id(t)==pid
             and process_times(p,C.byref(created),C.byref(exited),C.byref(kernelTime),C.byref(user)))
        birth=(created.high<<32)|created.low
        need(birth!=0)
        return (pid,tid,birth)
    def expected_image():
        path=C.create_unicode_buffer(32768);n=DWORD(len(path))
        return bool(image_name(book['process'],0,path,C.byref(n)) and n.value==len(path.value)
                    and n.value>0 and os.path.normcase(path.value)==os.path.normcase(str(output)))
    def membership():
        found=BOOL()
        return bool(in_job(book['process'],job,C.byref(found)) and found.value)
    def counts(phase):
        need(phase in accounting_expectations and phase not in accounting_receipts)
        minimum,maximum,expected_active=accounting_expectations[phase]
        info=Accounting();n=DWORD();expected_length=C.sizeof(info)
        receipt={'phase':phase,'query':'exception','length_class':'unobserved',
                 'returned_length':None,'expected_length':expected_length,
                 'total':None,'active':None,'terminated':None,'total_class':'unobserved','active_class':'unobserved',
                 'terminated_class':'unobserved',
                 'expected_total_min':minimum,'expected_total_max':maximum,'expected_active':expected_active}
        accounting_receipts[phase]=receipt
        try:
            ok=query_job(job,1,C.byref(info),expected_length,C.byref(n))
        except Exception:
            # No raw exception, data output or guessed length on API throw.
            raise
        if not ok:
            # Output structure and length are untrusted on failed query.
            receipt['query']='false'
            need(False)
        observed_length=n.value
        receipt['returned_length']=observed_length if 0<=observed_length<=128 else None
        receipt['length_class']='exact' if observed_length==expected_length else (
            'short' if observed_length<expected_length else 'long')
        if observed_length!=expected_length:
            receipt['query']='length_mismatch'
            need(False)
        total,active,terminated=info.total,info.active,info.terminated
        receipt['total']=total if 0<=total<=16 else None
        receipt['active']=active if 0<=active<=16 else None
        receipt['total_class']='bounded' if 0<=total<=16 else 'over16'
        receipt['active_class']='bounded' if 0<=active<=16 else 'over16'
        receipt['terminated']=terminated if 0<=terminated<=16 else None
        receipt['terminated_class']='bounded' if 0<=terminated<=16 else 'over16'
        # Classify only for the failure report. Callers below retain all
        # exact original acceptance and cleanup count comparisons.
        receipt['query']='exact_shape' if minimum<=total<=maximum and active==expected_active else 'shape_mismatch'
        return (total,active)
    def emit_closed_failure():
        # Only static stage/phase codes and bounded owned-job scalar data,
        # never a PID, handle, path, exception text or arbitrary output.
        stages={
            'fixed private containment host scope':'host_scope',
            'actual external retained fixed host job':'host_job',
            'actual fixed host suspended root creation':'root_creation',
            'original fixed host root identity and outer job membership':'root_pre_resume',
            'actual independent bounded fixed host root wait and receipt':'root_wait_receipt',
            'exact bounded native fixture refusal':'fixture_refused',
            'actual external and nested host job accounting proof':'complete_accounting',
        }
        primary='cleanup_after_candidate' if accepted else stages.get(failure_stage,'unclassified')
        launch=('returned_originals' if launch_originals else 'returned_unadopted') if launch_returned else (
            'attempted_unreturned' if launch_attempted else 'not_attempted')
        fixture='none';mask=None
        if recorded_refusal is not None:
            kind,observed=recorded_refusal
            if kind=='refused' and observed==0:fixture='refused'
            elif kind in ('inner','outer') and 1<=observed<=127:
                fixture=kind;mask=observed
        rows=[accounting_receipts[phase] for phase in accounting_expectations if phase in accounting_receipts]
        result={'primary_stage':primary,'launch_phase':launch,'fixture_refusal':fixture,
                'fixture_mask':mask,'cleanup_mask':cleanup_mask,'accounting':rows,'fixture_trace':fixture_trace}
        encoded=json.dumps(result,sort_keys=True,separators=(',',':'),ensure_ascii=True)
        if len(encoded)<=2048:
            print('Fixed containment closed failure receipt: '+encoded,flush=True)
        else:
            print('Fixed containment closed failure receipt: {"diagnostic":"unavailable"}',flush=True)
    def watch():
        try:
            remaining=max(0,deadline-time.monotonic())
            if stop.wait(remaining):return
            watch_state['fired']=True
            watch_state['terminated']=bool(terminate_job(job,EXPIRY))
        except Exception:
            watch_state['failed']=True
    def read_bounded(h,key,limit):
        try:
            raw=bytearray()
            while len(raw)<=limit:
                space=limit+1-len(raw)
                buf=C.create_string_buffer(space);n=DWORD()
                ok=read_file(h,buf,space,C.byref(n),None)
                if not ok:
                    need(C.get_last_error()==BROKEN and n.value==0)
                    read_state[key]=(True,bytes(raw));return
                need(0<n.value<=space and len(raw)+n.value<=limit)
                raw.extend(buf.raw[:n.value])
            read_state[key]=(False,b'')
        except Exception:
            read_state[key]=(False,b'')
    def decode_closed_receipt(raw,rc):
        if raw==b'OWNED_WGC_B1_CONTAINMENT PASS 2\r\n' and rc==0:return ('pass',0,None)
        match=re.fullmatch(rb'OWNED_WGC_B1_D4 ([A-Za-z0-9+/]{44})\r\n',raw)
        need(match is not None)
        payload=base64.b64decode(match.group(1),validate=True)
        need(len(payload)==33 and base64.b64encode(payload)==match.group(1) and payload[0]==4)
        scope,mask=payload[1],payload[2]
        need((scope==1 and rc==1 and mask==0) or (scope in (2,3) and rc==scope and 1<=mask<=127))
        status,exit_class=payload[3]&15,payload[3]>>4
        supervisor_mask=payload[4]
        need(status in (0,1,2,3) and exit_class in (0,1,2,3,4)
             and ((status==3 and 1<=supervisor_mask<=127) or (status!=3 and supervisor_mask==0))
             and (status!=0 or exit_class==0))
        # Inner public cleanup refusal can only be the original authenticated
        # supervisor cleanup status plus actual matching exit and same mask;
        # any additional outer cleanup uncertainty upgrades to outer scope.
        need(scope!=2 or (status==3 and exit_class==3 and supervisor_mask==mask))
        phases=('unobserved','setup','scope','pipes_watchdog','launch','suspended_identity',
                'send_resume','read_receipt','wait_exit','complete_counts','final_checks','passed')
        launches=('not_attempted','attempted_unreturned','returned_unadopted','returned_originals')
        # Compact fixed rows initial/suspended/complete/cleanup preserve the
        # existing JSON cap even when every phase is observed. Codes:
        # 0 unobserved, 1 false, 2 exception, 3 length_zero, 4 length_short,
        # 5 length_long_bounded, 6 length_long_over128, 7 exact48.
        # [code,total,active,terminated]: -1 unobserved, 17 over16.
        # False/throw/length mismatch never reads count fields.
        def trace(at):
            packed=payload[at];phase=packed&15;launch=packed>>4
            need(phase<len(phases) and launch<len(launches) and (phase>=4 or launch==0))
            rows=[]
            for offset in range(at+1,at+9,2):
                word=int.from_bytes(payload[offset:offset+2],'little')
                need(phase!=0 or word==0)
                if word<=6:
                    rows.append([word,-1,-1,-1])
                else:
                    need(word&0x8000)
                    fields=[(word>>shift)&31 for shift in (0,5,10)]
                    need(all(field<=17 for field in fields))
                    rows.append([7,*fields])
            return {'stage':phases[phase],'launch':launches[launch],'counts':rows}
        outer,normal,stall=trace(5),trace(14),trace(23)
        steps=('unobserved','read_body','require_exact_eof','close_original_read',
               'watchdog_not_fired','strict_deadline','authenticate_ready','clear_record')
        for inner,step in ((normal,payload[32]&15),(stall,payload[32]>>4)):
            need(step<len(steps) and ((inner['stage']=='read_receipt'
                 and inner['launch']=='returned_originals' and step!=0) or
                 (inner['stage']!='read_receipt' and step==0)))
            inner['receipt_step']=steps[step]
        # A successful supervisor record keeps original reserved bytes zero;
        # the strict positive inner predicates follow from validated status
        # and matching exit; don't infer additional observed counts.
        need(status in (2,3) or (payload[14:33]==bytes(19)))
        diagnostic={'version':4,'outer':outer,'supervisor_status':('unobserved','complete','refused','cleanup_unverified')[status],
                    'supervisor_exit':('unobserved','zero','general7','cleanup8','other')[exit_class],
                    'supervisor_mask':supervisor_mask if status==3 else None,'normal':normal,'stall':stall}
        return (('refused','inner','outer')[scope-1],mask,diagnostic)
    # The host verifier itself must be inside the independently time-limited
    # GitHub-hosted step/job. A kernel call can still hang before an original
    # launch returns; no watchdog state or empty-job kill certifies that race.
    try:
        stage='actual external retained fixed host job'
        job=adopt('job',create_job(None,None))
        flags=DWORD()
        need(get_handle(job,C.byref(flags)) and not flags.value&INHERIT)
        limits=Extended();limits.basic.flags=LIMITS;limits.basic.activeLimit=3
        need(set_job(job,9,C.byref(limits),C.sizeof(limits)))
        confirmed=Extended();n=DWORD()
        need(query_job(job,9,C.byref(confirmed),C.sizeof(confirmed),C.byref(n))
             and n.value==C.sizeof(confirmed) and confirmed.basic.flags==LIMITS and confirmed.basic.activeLimit==3)
        need(counts('initial')==(0,0))
        watchdog=threading.Thread(target=watch,daemon=True);watchdog.start()
        make_pipe('stdin_child','stdin_host',True)
        make_pipe('stdout_host','stdout_child',False)
        make_pipe('stderr_host','stderr_child',False)
        stage='actual fixed host suspended root creation'
        attr_size=SIZE()
        need(not init_attrs(None,2,0,C.byref(attr_size)) and C.get_last_error()==122
             and 0<attr_size.value<=65536)
        attr_mem=C.create_string_buffer(attr_size.value)
        need(C.addressof(attr_mem)%C.alignment(PVOID)==0)
        attrs=C.cast(attr_mem,PVOID)
        initialized=False
        try:
            need(init_attrs(attrs,2,0,C.byref(attr_size)));initialized=True
            jobs=(HANDLE*1)(job)
            selected=(HANDLE*3)(book['stdin_child'],book['stdout_child'],book['stderr_child'])
            need(update_attr(attrs,0,0x0002000D,C.cast(jobs,PVOID),C.sizeof(jobs),None,None)
                 and update_attr(attrs,0,0x00020002,C.cast(selected,PVOID),C.sizeof(selected),None,None))
            startup=StartupEx();startup.info.size=C.sizeof(StartupEx);startup.info.flags=0x100
            startup.info.stdin=selected[0];startup.info.stdout=selected[1];startup.info.stderr=selected[2]
            startup.attributes=attrs
            # Fixed absolute image and no arguments. Minimal fresh environment,
            # no shell/credential/profile/ambient handle or process discovery.
            command=C.create_unicode_buffer('"'+str(output)+'"')
            env=C.create_unicode_buffer('SystemRoot='+str(sysroot)+'\0TEMP='+str(work)+'\0TMP='+str(work)+'\0WINDIR='+str(sysroot)+'\0\0')
            pi=ProcessInfo()
            need(time.monotonic()<deadline and not watch_state)
            launch_attempted=True
            need(create_process(str(output),command,None,None,True,
                 0x00000004|0x00080000|0x08000000|0x00000400,
                 C.cast(env,PVOID),str(work),C.byref(startup),C.byref(pi)))
            launch_returned=True
            if valid(pi.process):adopt('process',pi.process)
            if valid(pi.thread):adopt('thread',pi.thread)
            need('process' in book and 'thread' in book)
            launch_originals=True
        finally:
            if initialized:delete_attrs(attrs)
        release('stdin_child');release('stdout_child');release('stderr_child');release('stdin_host')
        need(cleanup_mask==0)
        stage='original fixed host root identity and outer job membership'
        original=handle_identity()
        need(original[:2]==(pi.pid,pi.tid) and expected_image() and membership() and counts('suspended')==(1,1)
             and wait_one(book['process'],0)==TIMEOUT and wait_one(book['thread'],0)==TIMEOUT)
        for name,key,limit in (('stdout_host','out',64),('stderr_host','err',0)):
            reader=threading.Thread(target=read_bounded,args=(book[name],key,limit),daemon=True)
            readers.append((name,reader));reader.start()
        need(time.monotonic()<deadline and not watch_state and cleanup_mask==0 and original==handle_identity()
             and expected_image() and membership() and resume_thread(book['thread'])==1)
        stage='actual independent bounded fixed host root wait and receipt'
        while True:
            need(time.monotonic()<deadline and not watch_state and all(ok for ok,_ in list(read_state.values())))
            outcome=wait_one(book['process'],25)
            if outcome==ZERO:break
            need(outcome==TIMEOUT)
        need(wait_one(book['thread'],0)==ZERO and original==handle_identity())
        rc=DWORD();need(exit_code(book['process'],C.byref(rc)))
        for _,reader in readers:reader.join(max(0,deadline-time.monotonic()))
        need(time.monotonic()<deadline and not any(reader.is_alive() for _,reader in readers)
             and set(read_state)=={'out','err'} and read_state['out'][0] and read_state['err']==(True,b''))
        observed=decode_closed_receipt(read_state['out'][1],rc.value)
        if observed[0]!='pass':
            recorded_refusal=observed[:2]
            fixture_trace=observed[2]
            stage='exact bounded native fixture refusal'
            need(False)
        # Independent host accounting MUST observe all four processes: the
        # exact outer root, supervisor, normal child, stalled child. At most
        # three alive simultaneously. A receipt without terminal accounting,
        # original root exit/thread and independent deadline state is refusal.
        stage='actual external and nested host job accounting proof'
        need(counts('complete')==(4,0) and time.monotonic()<deadline and not watch_state)
        stop.set();watchdog.join(2)
        need(not watchdog.is_alive() and not watch_state and time.monotonic()<deadline)
        accepted=True
    except Exception:
        accepted=False;failure_stage=stage
    finally:
        # Failure cleanup has its own fixed typed mask, never a success
        # from the fact of trying. No search/reopen/kill by PID or name.
        stop.set()
        if watchdog is not None:
            try:
                watchdog.join(2)
                if watchdog.is_alive():cleanup_mask|=HOST_WATCH
            except Exception:cleanup_mask|=HOST_WATCH
        if not accepted and valid(job):
            try:
                if not terminate_job(job,CLEANUP):cleanup_mask|=HOST_JOB
            except Exception:cleanup_mask|=HOST_JOB
            if launch_attempted and (not launch_returned or 'process' not in book or 'thread' not in book):
                cleanup_mask|=HOST_LAUNCH
            if 'process' in book:
                try:
                    if wait_one(book['process'],2000)!=ZERO:cleanup_mask|=HOST_PROCESS
                except Exception:cleanup_mask|=HOST_PROCESS
            if 'thread' in book:
                try:
                    if wait_one(book['thread'],2000)!=ZERO:cleanup_mask|=HOST_THREAD
                except Exception:cleanup_mask|=HOST_THREAD
            if not launch_attempted or launch_returned:
                try:
                    total,active=counts('cleanup_returned' if launch_returned else 'cleanup_no_launch')
                    if active!=0 or not (1<=total<=4 if launch_returned else total==0):cleanup_mask|=HOST_COUNTS
                except Exception:cleanup_mask|=HOST_COUNTS
            else:cleanup_mask|=HOST_COUNTS
        # Ensure any still-open original child pipe ends cannot hold EOF.
        for name in ('stdin_child','stdout_child','stderr_child','stdin_host'):release(name)
        for name,reader in readers:
            try:
                reader.join(2)
                if reader.is_alive():cleanup_mask|=HOST_READERS
            except Exception:cleanup_mask|=HOST_READERS
        live_read_names={name for name,reader in readers if reader.is_alive()}
        for name in ('stdout_host','stderr_host'):
            # Don't close under an actual pending synchronous read. A live
            # reader is a typed refusal; isolated process/VM teardown owns
            # final cleanup, never cancel/reopen an arbitrary thread.
            if name not in live_read_names:release(name)
        release('thread');release('process')
        if watchdog is None or not watchdog.is_alive():release('job')
        if book:cleanup_mask|=HOST_CLOSE
    # No positive or typed model/fixture report until exact source/output
    # and private scratch identities have been checked again after release.
    stage='post-run exact source and independently owned host cleanup seal'
    unchanged_inputs();source_inventory()
    need(inventory()==expected_names and physical(str(output),True)==work/'owned-role-wire-containment.exe'
         and file_receipt(output)==identity and pe(output)==entry)
    if cleanup_mask:
        need(1<=cleanup_mask<=255)
        emit_closed_failure()
        print('Fixed containment host cleanup unverified mask: '+str(cleanup_mask),flush=True)
        stage='actual fixed external host cleanup unverified; no positive evidence'
        need(False)
    if not accepted:
        emit_closed_failure()
        if recorded_refusal is not None:
            kind,mask=recorded_refusal
            if kind=='inner':print('Fixed containment inner cleanup refusal mask: '+str(mask),flush=True)
            elif kind=='outer':print('Fixed containment outer cleanup refusal mask: '+str(mask),flush=True)
            elif kind=='refused':print('Fixed containment fixture refused.',flush=True)
        # Only the fixed stage name assigned by this trusted wrapper.
        stage=failure_stage
        need(False)
    need(not book and not watch_state and cleanup_mask==0 and not any(reader.is_alive() for _,reader in readers))
    print('PASS: actual fixed external root exit0, exact bounded receipt, original root/thread signal, retained host job total4 active0 and all original host handles released.')
try:
    need(len(sys.argv)==2)
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    proof=physical(str(Path(sys.argv[1])))
    need(proof.parent==temp and re.fullmatch(r'wgc-stage-b1-containment\.[A-Za-z0-9]+',proof.name))
    repo=physical(str(Path.cwd()));need(not proof.is_relative_to(repo))
    need(not any(k.upper() in ('BASH_ENV','ENV','MANUS_SELECTED_PROCESS_TEST_CHILD') for k in os.environ))
    stage='sterile exact source and no product output roots'
    source_inventory()
    print('PASS: exact 827-file diagnostic source; no product build or output roots.')
    output,identity,entry,work,sysroot,unchanged,inventory=compile_csharp()
    print('PASS: actual exact signed-reference x64 IL-only no-UI Windows-subsystem containment executable compiled; managed MethodDef entry verified.')
    run_fixed_containment(output,identity,entry,work,sysroot,unchanged,inventory)
    print('PASS: actual one fixed B1 no-UI fixture receipt; original root and nested host accounting, normal/stall cases; source and executable unchanged.')
    print('PASS: only fixed owned no-UI process containment; no target marker, Rust executable, UI, real window, WGC, input or hostile same-account swap proof.')
except Exception:
    raise SystemExit('FAIL: '+stage) from None
