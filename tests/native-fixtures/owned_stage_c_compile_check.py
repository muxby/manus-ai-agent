import hashlib,json,os,re,stat,sys,tomllib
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
def pairs(items):
    result={}
    for k,v in items:
        need(k not in result)
        result[k]=v
    return result
def reject_constant(v):
    raise ValueError('nonstandard JSON')
def decode(b):
    result=json.loads(b,object_pairs_hook=pairs,parse_constant=reject_constant)
    def finite(x):
        if isinstance(x,float):
            need(__import__('math').isfinite(x))
        elif isinstance(x,list):
            for value in x: finite(value)
        elif isinstance(x,dict):
            for value in x.values(): finite(value)
    finite(result)
    return result
def read_json(p,max_bytes=64*1024*1024):
    p=plain(p,True)
    need(0<p.stat().st_size<=max_bytes)
    data=decode(p.read_text(encoding='utf-8'))
    need(type(data) is dict)
    return data
def canonical(d):
    return hashlib.sha256(json.dumps(d,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode('utf-8')).hexdigest()
def git(*args):
    return subprocess.check_output(['git',*args],stderr=subprocess.DEVNULL)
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
def config_gate():
    # Cargo probes ancestors of its cwd and its own home. Also
    # reject submanifest configurations and project/home symlink aliases.
    directories=set()
    for path in (repo,app_manifest.parent,preview_manifest.parent):
        directories.update((path,*path.parents))
    home=physical(str(Path.home()),False)
    configured=os.environ.get('CARGO_HOME')
    cargo_home=Path(configured) if configured is not None else home/'.cargo'
    need(cargo_home.is_absolute())
    need(physical(str(cargo_home))==cargo_home)
    config_dirs={p/'.cargo' for p in directories}|{cargo_home}
    for directory in config_dirs:
        try: directory.lstat()
        except FileNotFoundError: continue
        physical(str(directory))
        for name in ('config','config.toml'):
            absent(directory/name)
    need(not any(name in os.environ for name in ('RUSTC','RUSTFLAGS','RUSTDOCFLAGS','RUSTC_WRAPPER','RUSTC_WORKSPACE_WRAPPER','RUSTUP_OVERRIDE_HOST_TRIPLE','CARGO_ENCODED_RUSTFLAGS','CARGO_TARGET_DIR','CARGO_BUILD_TARGET','CARGO_BUILD_RUSTC','CARGO_BUILD_RUSTC_WRAPPER','CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER','BASH_ENV','ENV','MANUS_SELECTED_PROCESS_TEST_CHILD')))
    # Fixed sanitizer does not forward target runners, registry,
    # alternate sources, Cargo aliases or config environment keys.
    need(not any(name.upper().startswith(('CARGO_TARGET_','CARGO_ALIAS_','CARGO_SOURCE_','CARGO_REGISTRY_','CARGO_REGISTRIES_','CARGO_PROFILE_','CARGO_TERM_')) for name in os.environ))
def one_package(meta,name,manifest):
    m=physical(str(manifest.resolve(strict=True)),True)
    choices=[p for p in meta['packages'] if p.get('name')==name and p.get('source') is None and p.get('version')=='0.1.0']
    need(len(choices)==1)
    p=choices[0]
    need(physical(p['manifest_path'],True)==m and isinstance(p['id'],str) and 0<len(p['id'])<=2048)
    return p
def verify_lock(meta):
    verify_stage_c_existing_sha2_lock_delta()
    lock=tomllib.loads(physical(str(app_manifest.parent/'Cargo.lock'),True).read_text(encoding='utf-8'))
    packages=lock['package']
    need(type(packages) is list and 2<=len(packages)<=4096)
    versions={}
    for p in packages:
        key=(p['name'],p['version'],p.get('source'))
        need(key not in versions)
        versions[key]=p
    registry='registry+https://github.com/rust-lang/crates.io-index'
    need({(n,v) for n,v,src in versions if src is None}=={('manus-tauri','0.1.0'),('manus-windows-window-preview','0.1.0')})
    need(all(src in (None,registry) for n,v,src in versions))
    for name,version,checksum in (
        ('png','0.17.16','82151a2fc869e011c153adc57cf2789ccb8d9906ce52c0b39a6b5697749d7526'),
        ('sha2','0.10.9','a7507d819769d01a365ab707794a4084392c824f54a7a6a7862f8c3d0892b283'),
        ('windows','0.62.2','527fadee13e0c05939a6a05d5bd6eec6cd2e3dbd648b9f8e447c6518133d8580'),
        ('windows-capture','2.0.1','09046acbe9b6d039cde50e8c8178d95bb0f9b33ed7feccc4465dadc5404b31b4')):
        need(versions[(name,version,registry)]['checksum']==checksum)
    need(set(versions[('manus-windows-window-preview','0.1.0',None)]['dependencies'])=={'png 0.17.16','sha2 0.10.9','windows 0.62.2','windows-capture'})
    metadata={}
    for p in meta['packages']:
        need(p['id'] not in metadata and (p['name'],p['version'],p.get('source')) in versions)
        metadata[p['id']]=p
    need({p['id'] for p in metadata.values() if p.get('source') is None}=={app['id'],preview['id']})
    nodes={}
    for n in meta['resolve']['nodes']:
        need(n['id'] not in nodes and n['id'] in metadata)
        nodes[n['id']]=n
    need(meta['resolve']['root']==app['id'] and meta['workspace_members']==[app['id']])
    app_edges=nodes[app['id']]['deps']
    need(sum(1 for e in app_edges if e['pkg']==preview['id'])==1)
    actual=set()
    for d in nodes[preview['id']]['deps']:
        p=metadata[d['pkg']]
        need(p.get('source')==registry)
        pair=(p['name'],p['version'])
        need(pair not in actual)
        if pair==('windows','0.62.2'):
            # Exact diagnostic manifest and all required generated features;
            # transitive features may be present but no required one absent.
            required_features=["Foundation_Metadata","Graphics_Capture","Win32_Foundation","Win32_Graphics_Dwm","Win32_System_Threading","Win32_UI_Controls","Win32_UI_WindowsAndMessaging","Win32_UI_Accessibility","Win32_Graphics_Gdi","Win32_System_Com","Win32_System_Variant","Win32_System_Ole","Win32_System_LibraryLoader","Win32_System_RemoteDesktop","Win32_System_StationsAndDesktops","Win32_UI_HiDpi","Win32_UI_Input_KeyboardAndMouse","Win32_Storage_FileSystem","Win32_System_Console","Win32_System_IO","Win32_System_JobObjects"]
            need(set(required_features)<=set(nodes[d['pkg']]['features']))
        actual.add(pair)
    need(actual=={('png','0.17.16'),('sha2','0.10.9'),('windows','0.62.2'),('windows-capture','2.0.1')})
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
ACTUAL_SOURCE_COUNT=839
ACTUAL_CHECKER_RELPATH='tests/native-fixtures/owned_stage_c_compile_check.py'
pins={".github/scripts/public-native-build-env.sh":"5f2503874acf402ff3cb28486be2d8feb765b2a3","src-tauri/Cargo.toml":"7fcb0e106b56c6582195d913ab1f81991d0f4386","src-tauri/Cargo.lock":"bcc9c69c31d8d60c032c5385b4445d5bdbb970df","src-tauri/windows-window-preview/Cargo.toml":"aae240352e8eae0515fdcaa837797f65b3e89b07","src-tauri/windows-window-preview/src/lib.rs":"f9f566dd0bec5fbaf153123263098bf2701f5bbf","src-tauri/windows-window-preview/src/picker.rs":"5acb6f39e3a75b5c1eae991c98bba87c6da94727","src-tauri/windows-window-preview/src/picker_receipt.rs":"7d1e978a21ed0cb4b8493d7bfb740fabd6625732","src-tauri/windows-window-preview/src/selected_process.rs":"587cff6e604ff1b8614fab90fb19f63ba0abdffa","src-tauri/windows-window-preview/src/gate.rs":"91e7dac30b0318c34f532521f9904c8b5b58af91","src-tauri/windows-window-preview/src/picker_layout.rs":"e08b10bdf0bea6f61d1880efedbe4a65142ffcbd","src-tauri/windows-window-preview/src/freefall_mapping.rs":"a31544d8b5d189f8330f66ddf4cd58c27395ecf3","src-tauri/windows-window-preview/src/freefall_sample.rs":"e906f7abcc9b94aeb447a5719f6482a2364f85f7","src-tauri/src/native_window_preview.rs":"8a3839f25aada26b651aff28bf6aa0ab06a09743","src-tauri/src/main.rs":"4111b510275396c082894690ee6ec1ea93cd7dd0","src-tauri/build.rs":"0aa796146fe8e1d8786a307426e35358458afaf2","src-tauri/capabilities/default.json":"5c0f3b68303e478f4fc1afdffd7d94f88d8e0182","src-tauri/tauri.conf.json":"b4303cc741c4a063619fb785e361cb047bc51bb2","src-tauri/gen/schemas/acl-manifests.json":"43da9ef60645a86b7c8ba013862edba31d1acba7","src-tauri/gen/schemas/capabilities.json":"87ddae222f7234be4f0b7631e62150ae5229316a","src-tauri/gen/schemas/desktop-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","src-tauri/gen/schemas/windows-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","package.json":"a6a81d0242fa1768e7e0128691d0e47aab37d913","package-lock.json":"2a89ba7d18705711d0d015e06a2a7781526d72dd","public/licenses/freefall-mit.txt":"87ad63f884afba7ccea1ef3dade5e8a0885d172f","public/licenses/windows-capture-2.0.1-mit.txt":"fd167720fc509e563d560565a1a712111d4ccf75","src-tauri/windows-window-preview/src/owned_capture_receipt.rs":"bb5b960299b6260e122d52b084a21cb1fdc2d30d","src-tauri/windows-window-preview/src/owned_marker_png.rs":"fc853541053cd6ec002d328ed2b446d4bd6a3476","src-tauri/windows-window-preview/src/owned_picker_box_witness.rs":"12ce2aa1e6adecc2d1bf1ff315e1d82b27600db9","tests/native-fixtures/window_inspection_marker.rs":"30c3fff1d426e4c65fe03f33672e8ec1c8a1a693","tests/native-fixtures/windows-inspection-marker.ps1":"9b1394313a19192ec661aa158b2ccdb17e1969bd","src-tauri/windows-window-preview/src/owned_onset_deadline.rs":"e2359498ac9abe7fb283514714206b9fd6292b7f","src-tauri/windows-window-preview/src/owned_gui_caller.rs":"fb97500bfcd28179c2ada3562008caf62b984c4d","src-tauri/windows-window-preview/src/owned_gui_host_wire.rs":"fbe644f5e0099b83d40b57b09ba05f11c26cc93f","tests/native-fixtures/owned_marker_target_a.cs":"2a1b5c451f9587f48623b8f60da36eda8eb5f113","tests/native-fixtures/owned_marker_decoy_b.cs":"fe9fb258a1c02be8efb2e3c5d9e85754e11d58b2","tests/native-fixtures/owned_marker_stage_c.cs":"a81859629cad2e1f7d28638c1041a658e0a323e2","tests/native-fixtures/owned_stage_c_wire.py":"29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251","tests/native-fixtures/owned_stage_c_host.py":"01d2de7ecf5513a7eb48b87c84cbfa462a731715","tests/native-fixtures/owned_stage_c_wire_cases.py":"5e47ca06ddf005ea9e53245565bda7bd1c3ea3b2","tests/native-fixtures/owned_stage_c_trust.ps1":"366cc5d9b6ae884c93ab516765b503b5ba5c5d94","tests/native-fixtures/owned_stage_c_root_acl.ps1":"40ea4decc483c09b1c05a486624712ac1cea6583","tests/native-fixtures/owned_stage_c_outer_wire.py":"d5fde46eb0c14f303fc79c8306ff79637dc4d45c","tests/native-fixtures/owned_stage_c_outer_supervisor.py":"f6cc3846e8d93542bad3b5ca126c43e33e98cd3e","tests/native-fixtures/owned_stage_c_outer_child.py":"11d34bdacc65c90c27b4c204ee1fb7d1623cd481","tests/native-fixtures/owned_stage_c_startup_probe.cs":"ade4a54027f222c6ca818ff2ac82cf9313accdec","tests/native-fixtures/owned_stage_c_marker_gate.cs":"3fa77cfdf016c8c913dfbc52d833434f44168a4c"}
def source_inventory(phase):
    need(phase in ('pre','metadata','rust','final'))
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
    need(len(expected)==839 and index==expected and len({p.casefold() for p in expected})==839)
    need(all(expected.get(p)==b for p,b in pins.items()))
    checker_rel='tests/native-fixtures/owned_stage_c_compile_check.py'
    checker_blob=expected.get(checker_rel)
    need(re.fullmatch(r'[0-9a-f]{40}',checker_blob or '') and git('rev-parse','HEAD:'+checker_rel).decode().strip()==checker_blob)
    private_checker=physical(str(proof/'check.py'),True)
    need(0<private_checker.stat().st_size<=131072 and blob(private_checker.read_bytes())==checker_blob)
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
    if phase=='metadata': add('src-tauri/target','optional-opaque')
    elif phase in ('rust','final'): add('src-tauri/target','opaque')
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
    # No generated ACL files or app build roots are permitted in this
    # diagnostic. It compiles only the preview unit harness.
    for p in (repo/'node_modules',repo/'dist',preview_manifest.parent/'target',preview_manifest.parent/'Cargo.lock'):
        absent(p)
    if phase=='pre': absent(target_root)

def metadata():
    global app,preview
    meta=read_json(proof/'meta.json')
    need(physical(meta['workspace_root'])==app_manifest.parent and Path(meta['target_directory'])==target_root)
    app=one_package(meta,'manus-tauri',app_manifest)
    preview=one_package(meta,'manus-windows-window-preview',preview_manifest)
    verify_lock(meta)
    return meta

def inspect_harness():
    path=plain(proof/'rust.jsonl',True)
    need(0<path.stat().st_size<=64*1024*1024)
    completed=[]
    candidates=[]
    with path.open('rb') as stream:
        for i,line in enumerate(stream):
            need(i<100000 and len(line)<=4*1024*1024)
            if not line.lstrip().startswith(b'{'):
                text=line.decode('utf-8','strict').strip()
                need(not text.startswith(('Running ','running ','test ','test result:')))
                continue
            message=decode(line.decode('utf-8','strict'))
            need(type(message) is dict)
            if message.get('reason')=='build-finished': completed.append(message)
            if message.get('reason') in ('compiler-artifact','build-script-executed'):
                # Do not accept product Tauri app compilation as the narrow gate.
                need(message.get('package_id')!=app['id'])
                if message.get('package_id')==preview['id'] and message.get('reason')=='compiler-artifact':
                    candidates.append(message)
    need(len(completed)==1 and completed[0].get('success') is True and len(candidates)==1)
    m=candidates[0]
    need(m['target']['kind']==['lib'] and m['target']['name']=='manus_windows_window_preview'
        and m['profile']['test'] is True and m.get('fresh') is False
        and physical(m['manifest_path'],True)==preview_manifest
        and physical(m['target']['src_path'],True)==preview_manifest.parent/'src'/'lib.rs')
    binary=physical(m['executable'],True)
    rel=binary.relative_to(target_root).parts
    if rel and rel[0]=='x86_64-pc-windows-msvc': rel=rel[1:]
    deps=len(rel)==3 and rel[:2]==('release','deps')
    unit=len(rel)==6 and rel[:3]==('release','build','manus-windows-window-preview') and re.fullmatch(r'[0-9a-f]{16}',rel[3]) and rel[4]=='out'
    need((deps or unit) and re.fullmatch(r'manus_windows_window_preview-[0-9a-f]{16}\.exe',rel[-1]))
    exes=[physical(f,True) for f in m['filenames'] if isinstance(f,str) and f.lower().endswith('.exe')]
    need(len(exes)==1 and exes[0]==binary)
    err=plain(proof/'rust.err',True)
    need(err.stat().st_size<=16*1024*1024)
    raw=err.read_bytes()
    need(b'\0' not in raw and not any(line.strip().startswith(('Running ','running ','test ','test result:')) for line in raw.decode('utf-8','strict').splitlines()))
    native_owned_harness_pe(binary)
    return binary

# HELD exact diagnostic-only Cargo.lock inverse, to be called as part of
# the existing R2 verify_lock before accepting actual locked metadata.
# No Cargo invocation, file write or dependency source changes here.
def verify_stage_c_existing_sha2_lock_delta():
    rel='src-tauri/Cargo.lock'
    expected='bcc9c69c31d8d60c032c5385b4445d5bdbb970df'
    need(pins.get(rel)==expected)
    path=physical(str(repo/'src-tauri'/'Cargo.lock'),True)
    before=file_receipt(path)
    canonical_blob(path,expected,rel)
    raw=path.read_bytes()
    body=raw if blob(raw)==expected else raw.replace(b'\r\n',b'\n')
    need(len(body)==167521 and blob(body)==expected and hashlib.sha256(body).hexdigest()=='27b565e09b2b9770b41d0bc30a3ea50c8af95fad2236e1b8bcb22e4d9e2a13eb'
         and b'\r' not in body and b'\0' not in body and file_receipt(path)==before)
    old=b'[[package]]\nname = "manus-windows-window-preview"\nversion = "0.1.0"\ndependencies = [\n "png 0.17.16",\n "windows 0.62.2",\n "windows-capture",\n]\n\n'
    new=old.replace(b' "png 0.17.16",\n',b' "png 0.17.16",\n "sha2 0.10.9",\n')
    need(body.count(new)==1 and old not in body)
    prior=body.replace(new,old,1)
    need(len(prior)==167505 and blob(prior)=='617ecf545a0e3a9ffdf0eeefafeb50d0fcd2cb69')
    old_doc=tomllib.loads(prior.decode('utf-8','strict'))
    new_doc=tomllib.loads(body.decode('utf-8','strict'))
    old_rows=[p for p in old_doc['package'] if p['name']=='manus-windows-window-preview' and p['version']=='0.1.0' and p.get('source') is None]
    new_rows=[p for p in new_doc['package'] if p['name']=='manus-windows-window-preview' and p['version']=='0.1.0' and p.get('source') is None]
    need(len(old_rows)==len(new_rows)==1 and old_rows[0]['dependencies']==['png 0.17.16','windows 0.62.2','windows-capture']
         and new_rows[0]['dependencies']==['png 0.17.16','sha2 0.10.9','windows 0.62.2','windows-capture'])
    new_rows[0]['dependencies'].remove('sha2 0.10.9')
    need(old_doc==new_doc)


# HELD Stage C compile-only fragment. NOT FOR EXECUTION.
# Intended exact insertion in the separately sealed private source/lock checker.
# Existing R2 physical/need/file_receipt/canonical_blob/git and source_inventory
# functions remain required. This fragment has no entry point and does not
# import either GUI role, launch an executable under test, or load managed IL.
# Do not activate absent complete exact nonmerge source and review.
def managed_marker_pe(file):
    # Fixed x64 managed Windows-subsystem fixture EXE, PE/CLI and metadata proof only.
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
def compile_fixed_marker_stage_c():
    global stage
    stage='fixed Microsoft C# compiler and reference-pack physical provenance'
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
    source_paths=('tests/native-fixtures/owned_marker_target_a.cs','tests/native-fixtures/owned_marker_decoy_b.cs','tests/native-fixtures/owned_marker_stage_c.cs')
    expected_sources={'tests/native-fixtures/owned_marker_target_a.cs':'2a1b5c451f9587f48623b8f60da36eda8eb5f113',
                      'tests/native-fixtures/owned_marker_decoy_b.cs':'fe9fb258a1c02be8efb2e3c5d9e85754e11d58b2',
                      'tests/native-fixtures/owned_marker_stage_c.cs':'a81859629cad2e1f7d28638c1041a658e0a323e2'}
    need(tuple(expected_sources)==source_paths and all(pins.get(rel)==value for rel,value in expected_sources.items()))
    srcs=[physical(str(repo.joinpath(*rel.split('/'))),True) for rel in source_paths]
    for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
    source_before=[file_receipt(src) for src in srcs]
    work=proof/'csharp'
    work.mkdir(mode=0o700)
    physical(str(work))
    script=physical(str(proof/'verify-csharp-trust.ps1'),True)
    need(0<script.stat().st_size<=16384 and hashlib.sha256(script.read_bytes()).hexdigest()=='82b2b0cd6af908f9a056f38e702f1ff081d2a8fc72d755482630ab16198e4a60')
    script_before=file_receipt(script)
    allowed={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','refused.receipt','owned-marker-stage-c.exe'}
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
        need(p.stat().st_size<=max_bytes)
    def unchanged_inputs():
        need([file_receipt(p) for p in [csc,ps,*inputs]]==before)
        need(file_receipt(script)==script_before)
        for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
        need([file_receipt(src) for src in srcs]==source_before)

    def compiler_failure_receipt(rc):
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
    if parsed.returncode==2 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_REFUSED'):
        stage='fixed signed-reference trust script rejected by native PowerShell parser'
        need(False)
    need(parsed.returncode==0 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_OK'))
    unchanged_inputs()
    print('PASS: native PowerShell parser accepted exact fixed trust script; body not invoked by parser.')

    stage='fixed trust script process or bounded pre-entry receipt'
    with (proof/'trust.log').open('xb') as log:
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
    output=work/'owned-marker-stage-c.exe'
    need(not output.exists())
    args=[str(csc),'/noconfig','/nostdlib+','/target:winexe','/platform:x64','/main:Manus.OwnedMarkerDiagnostic.FixedMarkerStageC','/optimize+','/warnaserror+','/out:'+str(output)]
    args+=['/reference:'+str(ref) for ref in inputs]
    args.extend(str(src) for src in srcs)
    marker_holder=FixedNativeStartupFiles(marker_compiler=True)
    source_keys=('marker-a-source','marker-b-source','marker-role-source')
    try:
        stage='fixed marker compiler native source holds'
        need([marker_holder.hold(key) for key in source_keys]==source_before)
        unchanged_inputs()
        stage='direct fixed absolute C# compiler process'
        with (proof/'compiler.log').open('xb') as log:
            result=subprocess.run(args,cwd=work,stdout=log,stderr=subprocess.STDOUT,timeout=120)
        stage='fixed marker compiler native source post-proof'
        need([marker_holder.verify(key) for key in source_keys]==source_before)
        unchanged_inputs()
    finally:
        try:marker_holder.close()
        except Exception:
            stage='fixed marker compiler native source close refused'
            raise
    bounded_log('compiler.log',1024*1024)
    if result.returncode!=0:
        stage='actual direct fixed C# compiler returned nonzero'
        print('C# compiler failure receipt: '+json.dumps(compiler_failure_receipt(result.returncode),sort_keys=True,separators=(',',':')),flush=True)
        need(False)
    stage='fixed C# marker Windows-subsystem PE and managed entry proof'
    need(inventory()=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-marker-stage-c.exe'})
    need(marker('parser.receipt','PARSER_OK') and marker('entry.receipt','TRUST_WRAPPER_ENTERED') and marker('scope.receipt','TRUST_SCOPE_OK') and marker('trust.receipt','TRUST_PROVENANCE_OK'))
    unchanged_inputs()
    physical(str(output),True)
    entry=managed_marker_pe(output)
    exact_output=file_receipt(output)
    need(file_receipt(output)==exact_output)
    unchanged_inputs()
    return output,exact_output,entry,work,sysroot,unchanged_inputs,inventory


# HELD fixed Stage C support-source preparation, private ACL invocation and

def stage_c_support_source_seals():
    # (repo path, Git blob, canonical bytes, raw SHA-256, private name or None)
    return (
      ('tests/native-fixtures/owned_stage_c_trust.ps1',
       '366cc5d9b6ae884c93ab516765b503b5ba5c5d94',3783,
       '82b2b0cd6af908f9a056f38e702f1ff081d2a8fc72d755482630ab16198e4a60',
       'verify-csharp-trust.ps1'),
      ('tests/native-fixtures/owned_stage_c_root_acl.ps1',
       '40ea4decc483c09b1c05a486624712ac1cea6583',5883,
       '73416133d45f95077556d2e4b9de9e2a46117f610d55fa26689089fc604da9b2',
       'verify-owned-root-acl.ps1'),
      ('tests/native-fixtures/owned_stage_c_wire.py',
       '29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251',7817,
       '15a54151797c3b10e60c150c9a10a906d5fee2a64403c57e4cde2b7f0a7a2f74',
       'role_modules/owned_stage_c_wire.py'),
      ('tests/native-fixtures/owned_stage_c_host.py',
       '01d2de7ecf5513a7eb48b87c84cbfa462a731715',15567,
       'f30f1f29c491b9538c170781e57ef18b92472426374a68b53d8042ffb674a592',
       'role_modules/owned_stage_c_host.py'),
      ('tests/native-fixtures/owned_stage_c_outer_wire.py',
       'd5fde46eb0c14f303fc79c8306ff79637dc4d45c',7343,
       '50527225929d19ec6ea9a6db15b5554ad085eed59755e9d3b8285eed7219f82c',
       'role_modules/owned_stage_c_outer_wire.py'),
      ('tests/native-fixtures/owned_stage_c_outer_supervisor.py',
       'f6cc3846e8d93542bad3b5ca126c43e33e98cd3e',38433,
       '27d32c40ba63c6fd217fdf321e591cb304dc23b4bca917488371402df8c33b7a',
       'role_modules/owned_stage_c_outer_supervisor.py'),
      ('tests/native-fixtures/owned_stage_c_outer_child.py',
       '11d34bdacc65c90c27b4c204ee1fb7d1623cd481',15185,
       '1f742feabf6c24fead54d0dd2e63f66f721254cbebb6cf308457f3d6067d5a3c',
       'role_modules/owned_stage_c_outer_child.py'),
      ('tests/native-fixtures/owned_stage_c_startup_probe.cs',
       'ade4a54027f222c6ca818ff2ac82cf9313accdec',54433,
       'e4a0a8e8d0dc28bdc4556f15eff40bc2fb572d409c830447a50030e84a6ae72b',
       None),
      ('tests/native-fixtures/owned_stage_c_marker_gate.cs',
       '3fa77cfdf016c8c913dfbc52d833434f44168a4c',32932,'51c3d9e690dd4ad863e0912da7e23777b77e8040d4b60b1ddc83d62f67c8ee49',None),
      ('tests/native-fixtures/owned_stage_c_wire_cases.py',
       '5e47ca06ddf005ea9e53245565bda7bd1c3ea3b2',5095,
       '915d416537da703a5e5235d5c3dc74ceb04ac7b57e5d3391497b9c5108b7effe',
       None),
    )

def fixed_stage_c_support_bytes(row):
    need(row in stage_c_support_source_seals())
    rel,expected,length,sha,_=row
    need(pins.get(rel)==expected)
    src=physical(str(repo.joinpath(*rel.split('/'))),True)
    before=file_receipt(src)
    need(0<before['identity'][2]<=65536)
    canonical_blob(src,expected,rel,max_bytes=65536)
    raw=src.read_bytes()
    body=raw if blob(raw)==expected else raw.replace(b'\r\n',b'\n')
    need(len(body)==length and blob(body)==expected and hashlib.sha256(body).hexdigest()==sha and
         b'\r' not in body and b'\0' not in body and file_receipt(src)==before)
    return body,before

def stage_fixed_stage_c_support_sources():
    import ast
    need(physical(str(proof)).parent==physical(str(Path(os.environ['RUNNER_TEMP'])))
         and re.fullmatch(r'wgc-stage-c-role-compile\.[A-Za-z0-9]+',proof.name))
    absent(proof/'role_modules')
    (proof/'role_modules').mkdir(mode=0o700)
    need(physical(str(proof/'role_modules'))==proof/'role_modules')
    result={}
    for row in stage_c_support_source_seals():
        rel,expected,length,sha,name=row
        body,before=fixed_stage_c_support_bytes(row)
        if rel.endswith('.py'):
            parsed=ast.parse(body,filename=Path(rel).name,mode='exec')
            need(isinstance(parsed,ast.Module))
        if name is None:
            result[rel]=(before,None)
            continue
        target=proof.joinpath(*name.split('/'))
        absent(target)
        with target.open('xb') as stream:
            need(stream.write(body)==length)
            stream.flush(); os.fsync(stream.fileno())
        staged=file_receipt(target)
        need(staged['identity'][2]==length and staged['sha256']==sha)
        result[rel]=(before,staged)
    need(sorted(p.name for p in (proof/'role_modules').iterdir())==
         ['owned_stage_c_host.py','owned_stage_c_outer_child.py','owned_stage_c_outer_supervisor.py','owned_stage_c_outer_wire.py','owned_stage_c_wire.py'])
    return result

def verify_fixed_stage_c_support_sources(seals):
    need(type(seals) is dict and set(seals)=={row[0] for row in stage_c_support_source_seals()})
    for row in stage_c_support_source_seals():
        rel,_,_,_,name=row
        _,before=fixed_stage_c_support_bytes(row)
        staged=None if name is None else file_receipt(proof.joinpath(*name.split('/')))
        need(seals[rel]==(before,staged))
    need(physical(str(proof/'role_modules'))==proof/'role_modules'
         and sorted(p.name for p in (proof/'role_modules').iterdir())==
         ['owned_stage_c_host.py','owned_stage_c_outer_child.py','owned_stage_c_outer_supervisor.py','owned_stage_c_outer_wire.py','owned_stage_c_wire.py'])

def fixed_stage_c_acl_script():
    ps=physical(str(physical(os.environ['SystemRoot'])/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),True)
    script=physical(str(proof/'verify-owned-root-acl.ps1'),True)
    identity=file_receipt(script)
    need(identity['identity'][2]==5883 and identity['sha256']=='73416133d45f95077556d2e4b9de9e2a46117f610d55fa26689089fc604da9b2')
    return ps,script,file_receipt(ps),identity

def parse_fixed_stage_c_acl_script():
    global stage
    stage='fixed private-root ACL script native parser'
    ps,script,ps_before,script_before=fixed_stage_c_acl_script()
    command="$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest; try { $work=(Get-Location).ProviderPath; $path=Join-Path $work 'verify-owned-root-acl.ps1'; $tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors); if ($null -ne $errors -and $errors.Count -ne 0) { exit 2 }; $bytes=[Text.Encoding]::ASCII.GetBytes('ACL_PARSER_OK'+[char]10); $f=[IO.File]::Open((Join-Path $work 'acl-parser.receipt'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); try { $f.Write($bytes,0,$bytes.Length); $f.Flush() } finally { $f.Dispose() }; exit 0 } catch { exit 5 }"
    absent(proof/'acl-parser.receipt')
    with (proof/'acl-parser.log').open('xb') as log:
        result=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',command],
                              cwd=proof,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    need(physical(str(proof/'acl-parser.log'),True).stat().st_size<=16384 and
         result.returncode==0 and file_receipt(ps)==ps_before and file_receipt(script)==script_before)
    receipt=physical(str(proof/'acl-parser.receipt'),True)
    need(receipt.stat().st_size==14 and receipt.read_bytes()==b'ACL_PARSER_OK\n')

def run_fixed_stage_c_acl(phase):
    global stage
    # Only literal calls from this fixed checker. Non-run gate invokes seal
    # only on the new empty fixed root and check after the two exact copies.
    # In this actual-only gate, post is invoked only by the trusted parent
    # after the retained outer checker and all three originals have closed.
    slots={'seal':('owned-root-acl-seal.receipt',b'OWNED_ROOT_ACL_SEALED\n'),
           'check':('owned-root-acl-check.receipt',b'OWNED_ROOT_ACL_CHECKED\n'),
           'post':('owned-root-acl-post.receipt',b'OWNED_ROOT_ACL_POST\n')}
    need(phase in slots)
    stage={'seal':'fixed empty private fixture-root DACL seal',
           'check':'two fixed image DACL and protected root check',
           'post':'post-role fixed private root DACL check'}[phase]
    ps,script,ps_before,script_before=fixed_stage_c_acl_script()
    parser=physical(str(proof/'acl-parser.receipt'),True)
    need(parser.stat().st_size==14 and parser.read_bytes()==b'ACL_PARSER_OK\n')
    root=physical(str(owned_root))
    need(root.parent==physical(str(Path(os.environ['RUNNER_TEMP']))) and
         re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',root.name))
    if phase=='seal':
        need(not any(root.iterdir()))
    else:
        seal=physical(str(proof/'owned-root-acl-seal.receipt'),True)
        token=slots['seal'][1]
        need(seal.stat().st_size==len(token) and seal.read_bytes()==token)
        need(sorted(p.name for p in root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
        if phase=='post':
            check=physical(str(proof/'owned-root-acl-check.receipt'),True); token=slots['check'][1]
            need(check.stat().st_size==len(token) and check.read_bytes()==token)
    name,token=slots[phase]; receipt=proof/name
    absent(receipt)
    log_path=proof/('owned-root-acl-'+phase+'.log')
    with log_path.open('xb') as log:
        result=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-File',str(script),str(root),phase],
                              cwd=proof,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    need(physical(str(log_path),True).stat().st_size<=16384 and result.returncode==0
         and file_receipt(ps)==ps_before and file_receipt(script)==script_before)
    p=physical(str(receipt),True)
    need(p.stat().st_size==len(token) and p.read_bytes()==token)


# HELD Stage C native image staging fragment. NOT FOR EXECUTION.
# Insert only in an independently sealed compile-only private checker with
# exact R2 source inventory, locked graph, no-run compiler output and helpers.
# No entry point, GUI import, process creation, test registration/run or input.
# The future actual host must freshly compile and repeat these checks; no files
# are distributed or reused from an artifact-less compile-only job.

def native_owned_harness_pe(file):
    # Exact x64 PE32+ native executable with Windows GUI subsystem (2).
    # A real compiler output with console subsystem is a refusal, never patch
    # its header, change linker arguments externally or use RUSTFLAGS.
    import struct
    path=physical(str(file),True)
    size=path.stat().st_size
    need(64<=size<=512*1024*1024)
    with path.open('rb') as f:
        def read(off,n):
            need(type(off) is int and type(n) is int and 0<=off<=size and 0<=n<=4096 and off+n<=size)
            f.seek(off); data=f.read(n); need(len(data)==n); return data
        def u16(off): return struct.unpack('<H',read(off,2))[0]
        def u32(off): return struct.unpack('<I',read(off,4))[0]
        need(read(0,2)==b'MZ')
        h=u32(0x3c)
        need(64<=h<=min(size-24,16*1024*1024) and read(h,4)==b'PE\0\0' and u16(h+4)==0x8664)
        n,optsize,chars=u16(h+6),u16(h+20),u16(h+22)
        opt=h+24
        need(1<=n<=96 and 112+15*8<=optsize<=1024 and u16(opt)==0x20b
             and not(chars&0x2000) and bool(chars&0x0002) and u16(opt+68)==2)
        dirs=u32(opt+108); cli=u32(opt+112+14*8); clisize=u32(opt+116+14*8)
        need(15<=dirs<=16 and 112+dirs*8<=optsize and cli==0 and clisize==0)
        entry=u32(opt+16); section=opt+optsize
        need(entry!=0 and section+n*40<=size)
        mapped=[]
        for i in range(n):
            pos=section+i*40
            va,rs,raw,flags=u32(pos+12),u32(pos+16),u32(pos+20),u32(pos+36)
            if rs:
                need(raw!=0 and raw+rs<=size and va+rs<=0x100000000)
            if va<=entry and entry-va<rs:
                need(bool(flags&0x20000000) and bool(flags&0x20))
                mapped.append(raw+entry-va)
        need(len(mapped)==1 and 0<mapped[0]<size)
    # No DLL load, process invocation, symbol enumeration or test listing.
    return entry

def stage_fixed_stage_c_images(marker_result):
    # This is an internal link from the fixed compiler invocation in this
    # checker, not a callable path/EXE selector. owned_root was created by the
    # exact bootstrap under the ephemeral hosted runner temporary directory.
    # Its ACL must have been sealed separately before writing a single file.
    import ctypes as C
    from ctypes import wintypes as W
    import time
    need(os.name=='nt'
         and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
         and os.environ.get('RUNNER_OS')=='Windows'
         and os.environ.get('GITHUB_EVENT_NAME')=='pull_request'
         and os.environ.get('GITHUB_REPOSITORY')=='muxby/manus-ai-agent')
    need(C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
         and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    root=physical(str(owned_root))
    need(root.parent==temp and root!=proof and
         re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',root.name))
    need(not any(root.iterdir()))
    acl=physical(str(proof/'owned-root-acl-seal.receipt'),True)
    seal_token=b'OWNED_ROOT_ACL_SEALED\n'
    need(acl.stat().st_size==len(seal_token) and acl.read_bytes()==seal_token)
    config_gate(); source_inventory('rust'); metadata()
    marker,marker_receipt,marker_entry,work,_,marker_unchanged,marker_inventory=marker_result
    need(physical(str(work))==proof/'csharp' and
         marker==physical(str(work/'owned-marker-stage-c.exe'),True))
    need(marker_inventory()=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-marker-stage-c.exe'})
    marker_unchanged()
    need(managed_marker_pe(marker)==marker_entry and file_receipt(marker)==marker_receipt)
    # R2 exact no-run Cargo JSON parser resolves one fresh compiler-produced
    # candidate only, with exact package ID, test profile and path.
    rust=inspect_harness()
    need(rust==physical(str(rust),True) and rust.is_relative_to(target_root))
    rust_entry=native_owned_harness_pe(rust)
    rust_receipt=file_receipt(rust)
    need(read_json(proof/'rust-harness-identity.json',16384)==rust_receipt)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    HANDLE=W.HANDLE; DWORD=W.DWORD; BOOL=W.BOOL; PVOID=C.c_void_p
    class FT(C.Structure):
        _fields_=[('low',DWORD),('high',DWORD)]
    class FileInfo(C.Structure):
        _fields_=[('attributes',DWORD),('creation',FT),('access',FT),('write',FT),
                  ('volume',DWORD),('size_high',DWORD),('size_low',DWORD),
                  ('links',DWORD),('index_high',DWORD),('index_low',DWORD)]
    need(C.sizeof(FT)==8 and C.sizeof(FileInfo)==52 and
         tuple(getattr(FileInfo,k).offset for k,_ in FileInfo._fields_)==(0,4,12,20,28,32,36,40,44,48))
    def bind(name,rest,args):
        fn=getattr(kernel,name); fn.restype=rest; fn.argtypes=args; return fn
    create_file=bind('CreateFileW',HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
    file_info=bind('GetFileInformationByHandle',BOOL,[HANDLE,C.POINTER(FileInfo)])
    file_type=bind('GetFileType',DWORD,[HANDLE])
    handle_info=bind('GetHandleInformation',BOOL,[HANDLE,C.POINTER(DWORD)])
    final_path=bind('GetFinalPathNameByHandleW',DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
    read_file=bind('ReadFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    write_file=bind('WriteFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    file_pointer=bind('SetFilePointerEx',BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
    flush_file=bind('FlushFileBuffers',BOOL,[HANDLE])
    close_handle=bind('CloseHandle',BOOL,[HANDLE])
    owned=[]
    deadline=time.monotonic()+30.0
    def check_time():
        need(time.monotonic()<deadline)
    def acquire(path,sink):
        check_time()
        # Both source paths and target names come only from the fixed pair
        # below. OPEN_REPARSE_POINT makes a changed final leaf fail identity.
        h=create_file(str(path),0xc0000000 if sink else 0x80000000,
                      0 if sink else 1,None,1 if sink else 3,0x00200080,None)
        need(type(h) is int and 0<h<2**63)
        owned.append(h)
        return h
    def release(h):
        need(h in owned)
        # Exactly once even if the kernel refuses the close: fail closed.
        owned.remove(h)
        need(bool(close_handle(h)))
    def identity(h,path):
        check_time()
        f=FileInfo(); flags=DWORD(); name=C.create_unicode_buffer(32768)
        n=final_path(h,name,len(name),0)
        need(file_type(h)==1 and handle_info(h,C.byref(flags)) and not(flags.value&1)
             and file_info(h,C.byref(f)) and not(f.attributes&(0x400|0x10)) and f.links>0
             and 0<n<len(name) and n==len(name.value) and name.value.startswith('\\\\?\\')
             and os.path.normcase(name.value[4:])==os.path.normcase(str(path))
             and physical(str(path.parent))==path.parent)
        i=(f.volume,(f.index_high<<32)|f.index_low,(f.size_high<<32)|f.size_low,
           (f.creation.high<<32)|f.creation.low,(f.write.high<<32)|f.write.low,f.links)
        need(i[1]!=0)
        return i
    def stream(h,length,sink=None):
        check_time()
        pos=C.c_int64()
        need(file_pointer(h,0,C.byref(pos),0) and pos.value==0)
        used=0; digest=hashlib.sha256()
        while used<length:
            check_time()
            maximum=min(1024*1024,length-used); buf=C.create_string_buffer(maximum); n=DWORD()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            digest.update(buf.raw[:n.value]); used+=n.value
            if sink is not None:
                written=DWORD()
                need(write_file(sink,buf,n.value,C.byref(written),None) and written.value==n.value)
            C.memset(buf,0,maximum)
        extra=C.create_string_buffer(1); n=DWORD()
        need(read_file(h,extra,1,C.byref(n),None) and n.value==0
             and used==length)
        check_time()
        return digest.hexdigest()
    def copy_one(source,expected,destination,cap):
        need(type(expected) is dict and expected['path']==str(source)
             and len(expected['identity'])==4 and 0<expected['identity'][2]<=cap
             and re.fullmatch(r'[0-9a-f]{64}',expected['sha256'])
             and file_receipt(source)==expected)
        size=expected['identity'][2]
        need(destination.parent==root and destination.name in ('owned-marker-stage-c.exe','owned-stagec-rust.exe'))
        absent(destination)
        sh=acquire(source,False)
        before=identity(sh,source)
        need(before[2]==size)
        dh=acquire(destination,True)
        fresh=identity(dh,destination)
        need(fresh[2]==0 and fresh[5]==1 and fresh[:2]!=before[:2])
        need(stream(sh,size,dh)==expected['sha256'] and flush_file(dh)
             and identity(sh,source)==before)
        # Re-read completed bytes while the destination is still exclusively
        # held read/write. Flush before taking the stable receipt after close.
        need(stream(dh,size)==expected['sha256'])
        written=identity(dh,destination)
        need(written[:2]==fresh[:2] and written[2]==size and written[5]==1)
        release(dh)
        # Reopen the fixed copy read-only, no write/delete sharing. Its last
        # write time may become final when the original writer closes.
        dh=acquire(destination,False)
        sealed=identity(dh,destination)
        need(sealed[:4]==written[:4] and sealed[5]==1 and stream(dh,size)==expected['sha256']
             and identity(dh,destination)==sealed and identity(sh,source)==before
             and file_receipt(source)==expected)
        release(dh); release(sh)
        result=file_receipt(destination)
        need(result['identity'][2]==size and result['sha256']==expected['sha256'])
        return result
    try:
        marker_staged=copy_one(marker,marker_receipt,root/'owned-marker-stage-c.exe',16*1024*1024)
        rust_staged=copy_one(rust,rust_receipt,root/'owned-stagec-rust.exe',512*1024*1024)
        need(not owned and sorted(p.name for p in root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
        need(managed_marker_pe(root/'owned-marker-stage-c.exe')==marker_entry
             and native_owned_harness_pe(root/'owned-stagec-rust.exe')==rust_entry)
        need(file_receipt(root/'owned-marker-stage-c.exe')==marker_staged and
             file_receipt(root/'owned-stagec-rust.exe')==rust_staged)
        marker_unchanged(); config_gate(); source_inventory('rust'); metadata()
        need(file_receipt(marker)==marker_receipt and file_receipt(inspect_harness())==rust_receipt)
        check_time()
    finally:
        failed_close=False
        for h in reversed(owned):
            try:
                if not close_handle(h): failed_close=True
            except Exception: failed_close=True
        owned.clear()
        need(not failed_close)
    # Exact private in-process receipts, not artifact/public trace. A later
    # role runner still has to independently lock, verify and own both copies.
    return marker_staged,rust_staged



def exact_marker_compile_current_receipts():
    # Same fixed signed compiler/reference inputs, private C# trust receipt
    # files and literal three marker source bodies. This is a recheck after
    # the actual signed trust wrapper, not a substitute for it.
    system=physical(os.environ.get('SystemRoot') or os.environ.get('SYSTEMROOT') or os.environ.get('WINDIR'))
    program=physical(os.environ.get('ProgramFiles(x86)') or os.environ.get('PROGRAMFILES(X86)'))
    refs=physical(str(program/'Reference Assemblies'/'Microsoft'/'Framework'/'.NETFramework'/'v4.8'))
    fixed=[system/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe',
           system/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe']
    fixed.extend(refs/name for name in ('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll'))
    fixed.extend(repo/'tests'/'native-fixtures'/name for name in ('owned_marker_target_a.cs','owned_marker_decoy_b.cs','owned_marker_stage_c.cs'))
    fixed.append(proof/'verify-csharp-trust.ps1')
    work=physical(str(proof/'csharp'))
    tokens={'parser.receipt':b'PARSER_OK\n','entry.receipt':b'TRUST_WRAPPER_ENTERED\n',
            'scope.receipt':b'TRUST_SCOPE_OK\n','trust.receipt':b'TRUST_PROVENANCE_OK\n'}
    need(sorted(p.name for p in work.iterdir())==sorted(set(tokens)|{'owned-marker-stage-c.exe'}))
    for name,token in tokens.items():
        p=physical(str(work/name),True)
        need(p.stat().st_size==len(token) and p.read_bytes()==token)
        fixed.append(p)
    return [file_receipt(p) for p in fixed]

def verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry):
    # No launch, PE inspection by bytes only.
    need(physical(str(owned_root))==owned_root and sorted(p.name for p in owned_root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
    copied_marker=physical(str(owned_root/'owned-marker-stage-c.exe'),True)
    copied_rust=physical(str(owned_root/'owned-stagec-rust.exe'),True)
    need(file_receipt(copied_marker)==marker_staged and file_receipt(copied_rust)==rust_staged
         and managed_marker_pe(copied_marker)==marker_entry and native_owned_harness_pe(copied_rust)==rust_entry)

def compile_fixed_roles_only():
    global stage
    stage='current strict source, private support copies and no-run Rust artifact'
    metadata();binary=inspect_harness()
    rust_original=file_receipt(binary)
    rust_entry=native_owned_harness_pe(binary)
    need(read_json(proof/'rust-harness-identity.json',16384)==rust_original)
    support=stage_fixed_stage_c_support_sources()
    parse_fixed_stage_c_acl_script()
    run_fixed_stage_c_acl('seal')
    # Actual fixed signed-reference C# compilation, NOT a fixture launch.
    marker_result=compile_fixed_marker_stage_c()
    original,marker_original,marker_entry,_,_,unchanged,inventory=marker_result
    marker_inputs=exact_marker_compile_current_receipts()
    unchanged()
    stage='strict fixed private copied compiler images (no executable run)'
    marker_staged,rust_staged=stage_fixed_stage_c_images(marker_result)
    verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry)
    run_fixed_stage_c_acl('check')
    verify_fixed_stage_c_support_sources(support)
    config_gate();source_inventory('rust');metadata()
    unchanged()
    need(exact_marker_compile_current_receipts()==marker_inputs and file_receipt(original)==marker_original
         and file_receipt(inspect_harness())==rust_original)
    verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry)
    receipt={'support':support,'marker_inputs':marker_inputs,
             'marker_original':marker_original,'rust_original':rust_original,
             'marker_entry':marker_entry,'rust_entry':rust_entry,
             'marker_staged':marker_staged,'rust_staged':rust_staged}
    with (proof/'role-compile-seal.json').open('x',encoding='utf-8') as f:
        json.dump(receipt,f,sort_keys=True)
    print('PASS: fixed signed-reference x64 IL-only marker WinExe and exact fresh native GUI-subsystem Rust test image compiled and privately copied; no executable under test loaded or launched.')

# Failure-only closed Rust compiler JSON classifier. This is diagnostics from
# an already nonzero exact cargo --no-run invocation, never acceptance,
# source correction, retry or test execution. It does not read rust.err or
# print compiler text, package/path names, source spans or rendered messages.
def classify_fixed_rust_compile_failure(rc,meta):
    need(type(rc) is int and 1<=rc<=255)
    empty=lambda state: {
        'exit_class':'cargo101' if rc==101 else 'other_nonzero',
        'json_state':state,'build_finished':'absent',
        'preview_errors':0,'registry_errors':0,'unknown_errors':0,'codes':[]}
    report=empty('unavailable')
    # Exact package graph has already been verified by metadata()/verify_lock.
    # Bucket internal package IDs only; never retain/print them in receipt.
    registry='registry+https://github.com/rust-lang/crates.io-index'
    preview_id=preview['id']
    registry_ids={p['id'] for p in meta['packages'] if p.get('source')==registry}
    need(isinstance(preview_id,str) and 0<len(preview_id)<=2048
         and preview_id not in registry_ids and len(registry_ids)<=4096
         and all(isinstance(p,str) and 0<len(p)<=2048 for p in registry_ids))
    known=frozenset((
        'E0034','E0053','E0061','E0106','E0107','E0133','E0271','E0277',
        'E0282','E0283','E0308','E0310','E0382','E0412','E0425','E0432',
        'E0433','E0502','E0515','E0521','E0596','E0597','E0599','E0603',
        'E0605','E0609','E0616','E0624','E0631','E0658','E0716'))
    # Entire private failure JSON read is stable and bounded; no arbitrary
    # file, symlink/reparse, split output or raw text leaves this function.
    cap=16*1024*1024
    try:
        path=physical(str(proof/'rust.jsonl'),True)
        before=path.stat()
        ident=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
        if before.st_size>cap:return empty('overflow')
        with path.open('rb') as stream:
            if ident(os.fstat(stream.fileno()))!=ident(before):return report
            raw=stream.read(cap+1)
            if ident(os.fstat(stream.fileno()))!=ident(before):return report
        if (len(raw)!=before.st_size or len(raw)>cap or physical(str(path),True)!=path
                or ident(path.stat())!=ident(before)):return report
        if not raw:return empty('empty')
        normalized=raw.replace(b'\r\n',b'\n')
        if b'\r' in normalized or b'\0' in normalized:return empty('malformed')
        lines=normalized.split(b'\n')
        if lines and lines[-1]==b'':lines.pop()
        if len(lines)>50000 or any(len(line)>1024*1024 for line in lines):return empty('overflow')
        if not lines or any(not line for line in lines):return empty('malformed')
        counts={'preview':0,'registry':0,'unknown':0};pairs_seen=set();finished=[]
        overflow=False
        for line in lines:
            try:obj=decode(line.decode('utf-8','strict'))
            except Exception:return empty('malformed')
            if type(obj) is not dict or not isinstance(obj.get('reason'),str):return empty('malformed')
            reason=obj['reason']
            if reason=='build-finished':
                success=obj.get('success')
                if type(success) is not bool or finished:return empty('inconsistent')
                finished.append(success)
            elif reason=='compiler-message':
                msg=obj.get('message')
                if type(msg) is not dict or not isinstance(msg.get('level'),str):return empty('malformed')
                if msg['level']!='error':continue
                package_id=obj.get('package_id')
                bucket='unknown'
                if isinstance(package_id,str) and 0<len(package_id)<=2048:
                    if package_id==preview_id:bucket='preview'
                    elif package_id in registry_ids:bucket='registry'
                counts[bucket]+=1
                if counts[bucket]>64:
                    counts[bucket]=64;overflow=True
                code=msg.get('code')
                if code is None:closed='uncoded'
                elif type(code) is dict and isinstance(code.get('code'),str):
                    closed=code['code'] if code['code'] in known else 'other'
                else:return empty('malformed')
                # Fixed three buckets and 31 known E codes + two sentinels;
                # never print arbitrary compiler strings even if code-shaped.
                pairs_seen.add((bucket,closed))
        if finished==[True]:
            inconsistent=empty('inconsistent')
            inconsistent['build_finished']='conflicting'
            return inconsistent
        if len(pairs_seen)>16:overflow=True
        state='overflow' if overflow else 'valid'
        report={'exit_class':report['exit_class'],'json_state':state,
                'build_finished':'failed' if finished==[False] else 'absent',
                'preview_errors':counts['preview'],'registry_errors':counts['registry'],
                'unknown_errors':counts['unknown'],
                'codes':[{'bucket':bucket,'code':code} for bucket,code in sorted(pairs_seen)[:16]]}
        # Only closed enum, bounded counts, fixed allowlisted codes.
        return report
    except Exception:
        return empty('unavailable')


# HELD future actual-only passive supported desktop preflight.

def verify_supported_actual_host_desktop():
    global stage
    stage='supported hosted Windows interactive desktop preflight'
    import ctypes as C
    from ctypes import wintypes as W
    need(os.name=='nt' and sys.getwindowsversion().build>=26100
         and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
         and os.environ.get('RUNNER_OS')=='Windows'
         and os.environ.get('GITHUB_EVENT_NAME')=='pull_request'
         and os.environ.get('GITHUB_REPOSITORY')=='muxby/manus-ai-agent'
         and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
         and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    user=C.WinDLL('user32.dll',use_last_error=True,winmode=0x00000800)
    HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;PVOID=C.c_void_p
    class UserObjectFlags(C.Structure):
        _fields_=[('inherit',BOOL),('reserved',BOOL),('flags',DWORD)]
    need(C.sizeof(UserObjectFlags)==12 and
         tuple(getattr(UserObjectFlags,k).offset for k,_ in UserObjectFlags._fields_)==(0,4,8))
    def bind(dll,name,rest,args):
        fn=getattr(dll,name);fn.restype=rest;fn.argtypes=args;return fn
    session=bind(kernel,'ProcessIdToSessionId',BOOL,[DWORD,C.POINTER(DWORD)])
    current_tid=bind(kernel,'GetCurrentThreadId',DWORD,[])
    current_pid=bind(kernel,'GetCurrentProcessId',DWORD,[])
    station=bind(user,'GetProcessWindowStation',HANDLE,[])
    thread_desktop=bind(user,'GetThreadDesktop',HANDLE,[DWORD])
    open_input=bind(user,'OpenInputDesktop',HANDLE,[DWORD,BOOL,DWORD])
    close_desktop=bind(user,'CloseDesktop',BOOL,[HANDLE])
    object_info=bind(user,'GetUserObjectInformationW',BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    def valid(h):
        return type(h) is int and 0<h<2**63
    def name(h):
        need(valid(h))
        buffer=C.create_unicode_buffer(128);n=DWORD()
        need(object_info(h,2,C.byref(buffer),C.sizeof(buffer),C.byref(n))
             and 2<=n.value<=C.sizeof(buffer) and n.value%2==0)
        value=buffer.value
        need(0<len(value)<len(buffer) and n.value==(len(value)+1)*2)
        return value
    pid=current_pid();tid=current_tid();sid=DWORD()
    need(pid==os.getpid() and pid>0 and tid>0 and session(pid,C.byref(sid)) and sid.value>0)
    borrowed_station=station();borrowed_thread=thread_desktop(tid)
    flags=UserObjectFlags();n=DWORD()
    need(valid(borrowed_station) and valid(borrowed_thread)
         and object_info(borrowed_station,1,C.byref(flags),C.sizeof(flags),C.byref(n))
         and n.value==C.sizeof(flags) and bool(flags.flags&1)
         and name(borrowed_station)=='WinSta0' and name(borrowed_thread)=='Default')
    actual_input=open_input(0,False,1)
    need(valid(actual_input))
    try:
        need(name(actual_input)=='Default' and station()==borrowed_station
             and thread_desktop(tid)==borrowed_thread)
        again=DWORD()
        need(session(pid,C.byref(again)) and again.value==sid.value)
    finally:
        need(bool(close_desktop(actual_input)))
    # Borrowed station/thread handles are never closed or changed. A fixed
    # typed PASS is a passive prerequisite only; no capture/input authority.


# HELD future actual-only parent source/provenance envelope and pure child

def _actual_identity(st):
    return [st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns]

def _actual_stable_receipt(path,maximum,allow_empty=False):
    # Same receipt shape as the exact R2 compiler file_receipt and Native
    # outer supervisor. Empty stderr is permitted only at its fixed slot.
    path=physical(str(path),True)
    before=path.stat()
    need(type(maximum) is int and 0<=before.st_size<=maximum
         and (allow_empty or before.st_size>0))
    h=hashlib.sha256();used=0
    with path.open('rb') as f:
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
        for block in iter(lambda:f.read(1024*1024),b''):
            used+=len(block);need(used<=maximum);h.update(block)
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
    after=physical(str(path),True).stat()
    need(used==before.st_size and _actual_identity(after)==_actual_identity(before))
    return {'path':str(path),'identity':_actual_identity(after),'sha256':h.hexdigest()}

def _actual_stable_bytes(path,maximum,allow_empty=False):
    # Bounded source/envelope/receipt bodies only; no arbitrary executable
    # or large compiler log loaded into memory through this helper.
    path=physical(str(path),True);before=path.stat()
    need(type(maximum) is int and 0<=before.st_size<=maximum
         and (allow_empty or before.st_size>0))
    with path.open('rb') as f:
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
        raw=f.read(maximum+1)
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
    after=physical(str(path),True).stat()
    need(len(raw)==before.st_size and len(raw)<=maximum
         and _actual_identity(after)==_actual_identity(before))
    return raw,{'path':str(path),'identity':_actual_identity(after),
                'sha256':hashlib.sha256(raw).hexdigest()}

def _actual_relative_source(rel):
    need(isinstance(rel,str) and 0<len(rel.encode('utf-8'))<=1024
         and '\\' not in rel and ':' not in rel and '\0' not in rel)
    parts=rel.split('/')
    need(0<len(parts)<=32 and not any(x in ('','.','..') for x in parts))
    return parts

def _actual_source_row(rel,expected):
    # Parent has already verified exact Git checkout normalization. Child
    # repeats only raw SHA, identity and canonical blob, never hash-object.
    parts=_actual_relative_source(rel)
    need(re.fullmatch(r'[0-9a-f]{40}',expected))
    path=physical(str(repo.joinpath(*parts)),True);need(path.is_relative_to(repo))
    raw,receipt=_actual_stable_bytes(path,4*1024*1024,allow_empty=True)
    if blob(raw)!=expected:
        lf=raw.replace(b'\r\n',b'\n')
        need(raw!=lf and b'\r' not in lf and b'\0' not in lf and blob(lf)==expected)
    return {'path':rel,'mode':'100644','blob':expected,
            'identity':receipt['identity'],'sha256':receipt['sha256']}

def _actual_source_tree(rows):
    # Pure canonical Git tree hash over the exact parent-sealed leaf map:
    # every source leaf 100644, directory order by UTF-8 name plus '/'.
    root={}
    for row in rows:
        rel=row['path'];parts=_actual_relative_source(rel);current=root
        for part in parts[:-1]:
            value=current.setdefault(part,{})
            need(type(value) is dict);current=value
        need(parts[-1] not in current)
        current[parts[-1]]=row['blob']
    def digest(tree):
        need(len(tree)==len({k.casefold() for k in tree}))
        body=bytearray()
        keys=sorted(tree,key=lambda k:k.encode('utf-8')+(b'/' if type(tree[k]) is dict else b''))
        for name in keys:
            value=tree[name]
            if type(value) is dict:mode=b'40000';sha=digest(value)
            else:mode=b'100644';sha=value
            need(re.fullmatch(r'[0-9a-f]{40}',sha))
            body.extend(mode+b' '+name.encode('utf-8')+b'\0'+bytes.fromhex(sha))
        return hashlib.sha1(('tree '+str(len(body))+'\0').encode('ascii')+body).hexdigest()
    return digest(root)

def _actual_pure_source_inventory(rows,tree):
    # NO subprocess, Git, config loader, metadata or compiler. Complete source
    # leaf and physical parent inventory, with the same two known opaque
    # subtrees (.git and compiled target) as the exact parent's rust phase.
    need(type(ACTUAL_SOURCE_COUNT) is int and 817<ACTUAL_SOURCE_COUNT<=1024
         and type(rows) is list and len(rows)==ACTUAL_SOURCE_COUNT
         and re.fullmatch(r'[0-9a-f]{40}',tree))
    by_path={};total_bytes=0;previous=None
    for row in rows:
        need(type(row) is dict and set(row)=={'path','mode','blob','identity','sha256'}
             and row['mode']=='100644' and type(row['identity']) is list
             and len(row['identity'])==4 and all(type(x) is int for x in row['identity'])
             and 0<=row['identity'][2]<=4*1024*1024
             and re.fullmatch(r'[0-9a-f]{64}',row['sha256']))
        rel=row['path'];_actual_relative_source(rel)
        key=rel.encode('utf-8')
        need(rel not in by_path and (previous is None or previous<key))
        previous=key
        current=_actual_source_row(rel,row['blob'])
        need(current==row)
        by_path[rel]=row
        total_bytes+=row['identity'][2];need(total_bytes<=16*1024*1024)
    need(len(by_path)==ACTUAL_SOURCE_COUNT and len({p.casefold() for p in by_path})==ACTUAL_SOURCE_COUNT
         and all(rel in by_path and by_path[rel]['blob']==expected for rel,expected in pins.items())
         and ACTUAL_CHECKER_RELPATH in by_path and _actual_source_tree(rows)==tree)
    checker_raw,_=_actual_stable_bytes(proof/'check.py',512*1024)
    need(blob(checker_raw)==by_path[ACTUAL_CHECKER_RELPATH]['blob'])
    children={'':{}}
    def add(rel,leaf):
        parts=_actual_relative_source(rel)
        for i,name in enumerate(parts):
            parent='/'.join(parts[:i]);kind='directory' if i<len(parts)-1 else leaf
            entries=children.setdefault(parent,{})
            if name in entries:need(entries[name]==kind)
            else:entries[name]=kind
            if kind=='directory':children.setdefault('/'.join(parts[:i+1]),{})
    for rel in by_path:add(rel,'file')
    add('.git','opaque');add('src-tauri/target','opaque')
    need(1<=len(children)<=2048 and sum(len(v) for v in children.values())<=4096)
    for rel,entries in children.items():
        directory=repo if rel=='' else repo.joinpath(*rel.split('/'))
        need(physical(str(directory)).is_relative_to(repo)
             and len(entries)==len({name.casefold() for name in entries}))
        seen=set()
        with os.scandir(directory) as stream:
            for entry in stream:
                need(len(seen)<len(entries) and entry.name in entries and entry.name not in seen)
                need(physical(str(directory/entry.name),entries[entry.name]=='file').is_relative_to(repo))
                seen.add(entry.name)
        need(seen==set(entries))
    return by_path

def _actual_private_receipt_specs():
    own_python=physical(str(Path(sys.executable)),True)
    need(own_python.name.casefold()=='python.exe')
    return (
      ('python',own_python,512*1024*1024,False),
      ('checker',proof/'check.py',512*1024,False),
      ('bootstrap',proof/'role_modules'/'owned_stage_c_outer_child.py',65536,False),
      ('startup-source',proof/'startup-csharp'/'owned_stage_c_startup_probe.cs',65536,False),
      ('startup-partial',proof/'startup-csharp'/'owned_stage_c_marker_gate.cs',65536,False),
      ('startup-image',proof/'startup-csharp'/'owned-stagec-startup.exe',16*1024*1024,False),
      ('startup-compiler',proof/'native-startup-compile-seal.json',65536,False),
      ('startup-acl-seal',proof/'startup-acl-seal.receipt',64,False),
      ('startup-acl-check',proof/'startup-acl-check.receipt',64,False),
      ('metadata',proof/'meta.json',64*1024*1024,False),
      ('rust-jsonl',proof/'rust.jsonl',64*1024*1024,False),
      ('rust-stderr',proof/'rust.err',16*1024*1024,True),
      ('rust-identity',proof/'rust-harness-identity.json',16384,False),
      ('role-compile',proof/'role-compile-seal.json',65536,False),
      ('acl-seal',proof/'owned-root-acl-seal.receipt',64,False),
      ('acl-check',proof/'owned-root-acl-check.receipt',64,False),
    )

def _actual_exact_staged_bootstrap_receipt():
    raw,receipt=_actual_stable_bytes(proof/'role_modules'/'owned_stage_c_outer_child.py',65536)
    need(len(raw)==15185 and blob(raw)=='11d34bdacc65c90c27b4c204ee1fb7d1623cd481'
         and receipt['sha256']=='1f742feabf6c24fead54d0dd2e63f66f721254cbebb6cf308457f3d6067d5a3c'
         and b'\r' not in raw and b'\0' not in raw)
    return receipt

def _actual_private_receipts():
    receipts={name:_actual_stable_receipt(path,cap,empty)
              for name,path,cap,empty in _actual_private_receipt_specs()}
    need(receipts['bootstrap']==_actual_exact_staged_bootstrap_receipt())
    return receipts

def _actual_exact_acl_token(phase):
    slots={'seal':('owned-root-acl-seal.receipt',b'OWNED_ROOT_ACL_SEALED\n'),
           'check':('owned-root-acl-check.receipt',b'OWNED_ROOT_ACL_CHECKED\n'),
           'post':('owned-root-acl-post.receipt',b'OWNED_ROOT_ACL_POST\n')}
    need(phase in slots);name,token=slots[phase]
    raw,receipt=_actual_stable_bytes(proof/name,64)
    need(raw==token);return receipt

def _actual_parent_fresh_compiler_state(post):
    need(type(post) is bool)
    config_gate();source_inventory('final' if post else 'rust');metadata()
    binary=inspect_harness()
    seal=read_json(proof/'role-compile-seal.json',65536)
    need(set(seal)=={'support','marker_inputs','marker_original','rust_original','marker_entry','rust_entry','marker_staged','rust_staged'})
    need(type(seal['support']) is dict and all(type(v) is list and len(v)==2 for v in seal['support'].values()))
    verify_fixed_stage_c_support_sources({k:tuple(v) for k,v in seal['support'].items()})
    need(exact_marker_compile_current_receipts()==seal['marker_inputs'])
    original=physical(str(proof/'csharp'/'owned-marker-stage-c.exe'),True)
    need(file_receipt(original)==seal['marker_original'] and managed_marker_pe(original)==seal['marker_entry']
         and file_receipt(binary)==seal['rust_original'] and native_owned_harness_pe(binary)==seal['rust_entry']
         and read_json(proof/'rust-harness-identity.json',16384)==seal['rust_original'])
    for name in ('marker','rust'):
        need(seal[name+'_original']['sha256']==seal[name+'_staged']['sha256']
             and seal[name+'_original']['identity'][2]==seal[name+'_staged']['identity'][2])
    verify_current_owned_root_copies(seal['marker_staged'],seal['rust_staged'],seal['marker_entry'],seal['rust_entry'])
    _actual_exact_acl_token('seal');_actual_exact_acl_token('check')
    if post:_actual_exact_acl_token('post')
    else:absent(proof/'owned-root-acl-post.receipt')
    return seal

def _actual_parent_current_source_rows():
    expected={}
    for raw in git('ls-tree','-r','-z','HEAD').split(b'\0'):
        if not raw:continue
        m=re.fullmatch(rb'100644 blob ([0-9a-f]{40})\t(.+)',raw);need(m is not None)
        rel=m[2].decode('utf-8','strict');_actual_relative_source(rel)
        need(rel not in expected);expected[rel]=m[1].decode('ascii')
    need(len(expected)==ACTUAL_SOURCE_COUNT)
    rows=[_actual_source_row(rel,expected[rel]) for rel in sorted(expected,key=lambda p:p.encode('utf-8'))]
    tree=git('rev-parse','HEAD^{tree}').decode().strip()
    need(re.fullmatch(r'[0-9a-f]{40}',tree) and _actual_source_tree(rows)==tree
         and git('rev-parse','HEAD').decode().strip()==source_sha)
    _actual_pure_source_inventory(rows,tree)
    return rows,tree

def make_parent_actual_seal_after_fresh_compile(hold,startup,compiler_receipt):
    global stage
    stage='fresh current actual parent compiler/source/image seal'
    fresh=_actual_parent_fresh_compiler_state(False)
    absent(proof/'actual-parent-seal.json')
    absent(proof/'actual-child-terminal.receipt')
    absent(proof/'actual-outer-terminal.receipt')
    rows,tree=_actual_parent_current_source_rows()
    private=_actual_private_receipts()
    verify_fixed_native_startup(hold,startup,compiler_receipt)
    need(private['bootstrap']==fresh['support']['tests/native-fixtures/owned_stage_c_outer_child.py'][1]
         and fresh['support'][STARTUP_PROBE_RELPATH]==[startup['source_original'],None]
         and fresh['support'][STARTUP_PARTIAL_RELPATH]==[startup['partial_original'],None]
         and private['python']==startup['python']
         and private['startup-source']==startup['source'] and private['startup-partial']==startup['partial']
         and private['startup-image']==startup['image']
         and private['startup-compiler']==compiler_receipt
         and private['startup-acl-seal']==startup['acl_seal'] and private['startup-acl-check']==startup['acl_check'])
    body={'version':1,'head':source_sha,'tree':tree,'source_count':ACTUAL_SOURCE_COUNT,
          'repo':str(repo),'proof':str(proof),'owned_root':str(owned_root),
          'rows':rows,'private':private}
    raw=json.dumps(body,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
    need(0<len(raw)<=4*1024*1024)
    p=proof/'actual-parent-seal.json'
    with p.open('xb') as f:
        need(f.write(raw)==len(raw));f.flush();os.fsync(f.fileno())
    current,receipt=_actual_stable_bytes(p,4*1024*1024)
    need(current==raw)
    _actual_parent_fresh_compiler_state(False)
    need(_actual_private_receipts()==private)
    verify_fixed_native_startup(hold,startup,compiler_receipt)
    return body,receipt

# HELD actual-only trusted private source module loader. NOT FOR EXECUTION.

class FixedActualModules:
    _specs={
      'owned_stage_c_wire':(7817,'29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251','15a54151797c3b10e60c150c9a10a906d5fee2a64403c57e4cde2b7f0a7a2f74'),
      'owned_stage_c_host':(15567,'01d2de7ecf5513a7eb48b87c84cbfa462a731715','f30f1f29c491b9538c170781e57ef18b92472426374a68b53d8042ffb674a592'),
      'owned_stage_c_outer_wire':(7343,'d5fde46eb0c14f303fc79c8306ff79637dc4d45c','50527225929d19ec6ea9a6db15b5554ad085eed59755e9d3b8285eed7219f82c'),
      'owned_stage_c_outer_child':(15185,'11d34bdacc65c90c27b4c204ee1fb7d1623cd481','1f742feabf6c24fead54d0dd2e63f66f721254cbebb6cf308457f3d6067d5a3c'),
      'owned_stage_c_outer_supervisor':(38433,'f6cc3846e8d93542bad3b5ca126c43e33e98cd3e','27d32c40ba63c6fd217fdf321e591cb304dc23b4bca917488371402df8c33b7a'),
    }
    def __init__(self,kind):
        import ctypes as C
        from ctypes import wintypes as W
        need(kind=='parent' and os.name=='nt'
             and sys.flags.isolated==1 and sys.dont_write_bytecode
             and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2 and
             C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
        self.kind=kind;self.C=C;self.W=W
        self.root=physical(str(proof/'role_modules'))
        self.old_sys_path=list(sys.path);self.held={};self.loaded={};self.closed=False
        need(self.root.parent==proof and all(name not in sys.modules for name in self._specs))
        self._inventory()
        C=C;W=W;kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
        HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;PVOID=C.c_void_p
        class FT(C.Structure):
            _fields_=[('low',DWORD),('high',DWORD)]
        class FileInfo(C.Structure):
            _fields_=[('attributes',DWORD),('creation',FT),('access',FT),('write',FT),
                      ('volume',DWORD),('size_high',DWORD),('size_low',DWORD),
                      ('links',DWORD),('index_high',DWORD),('index_low',DWORD)]
        need(C.sizeof(FT)==8 and C.sizeof(FileInfo)==52 and
             tuple(getattr(FileInfo,k).offset for k,_ in FileInfo._fields_)==(0,4,12,20,28,32,36,40,44,48))
        self.FileInfo=FileInfo
        def bind(name,rest,args):
            fn=getattr(kernel,name);fn.restype=rest;fn.argtypes=args;return fn
        self._create=bind('CreateFileW',HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
        self._info=bind('GetFileInformationByHandle',BOOL,[HANDLE,C.POINTER(FileInfo)])
        self._final=bind('GetFinalPathNameByHandleW',DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
        self._typ=bind('GetFileType',DWORD,[HANDLE])
        self._flags=bind('GetHandleInformation',BOOL,[HANDLE,C.POINTER(DWORD)])
        self._read=bind('ReadFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
        self._seek=bind('SetFilePointerEx',BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
        self._close=bind('CloseHandle',BOOL,[HANDLE])

    def _inventory(self):
        need(not self.closed and physical(str(self.root))==self.root and self.root.parent==proof
             and sorted(p.name for p in self.root.iterdir())==sorted(name+'.py' for name in self._specs)
             and sys.path==self.old_sys_path)

    def _held_source(self,name):
        C=self.C;W=self.W
        need(not self.closed and name in self._specs)
        size,expected_blob,expected_sha=self._specs[name]
        need(0<size<=65536)
        path=physical(str(self.root/(name+'.py')),True)
        need(path.parent==self.root)
        if name not in self.held:
            h=self._create(str(path),0x80000000,1,None,3,0x00200080,None)
            need(type(h) is int and 0<h<2**63 and h not in self.held.values())
            self.held[name]=h
        h=self.held[name]
        def ident():
            f=self.FileInfo();bits=W.DWORD();target=C.create_unicode_buffer(32768)
            n=self._final(h,target,len(target),0)
            need(self._typ(h)==1 and self._flags(h,C.byref(bits)) and not(bits.value&1)
                 and self._info(h,C.byref(f)) and not(f.attributes&(0x400|0x10))
                 and f.links==1 and ((f.index_high<<32)|f.index_low)!=0
                 and 0<n<len(target) and n==len(target.value) and target.value.startswith('\\\\?\\')
                 and os.path.normcase(target.value[4:])==os.path.normcase(str(path))
                 and ((f.size_high<<32)|f.size_low)==size)
            return (f.volume,(f.index_high<<32)|f.index_low,
                    (f.creation.high<<32)|f.creation.low,(f.write.high<<32)|f.write.low,size)
        before=ident()
        pos=C.c_int64();need(self._seek(h,0,C.byref(pos),0) and pos.value==0)
        buf=C.create_string_buffer(size);used=0
        try:
            while used<size:
                count=W.DWORD()
                need(self._read(h,C.byref(buf,used),size-used,C.byref(count),None)
                     and 0<count.value<=size-used)
                used+=count.value
            extra=C.create_string_buffer(1);count=W.DWORD()
            need(self._read(h,extra,1,C.byref(count),None) and count.value==0)
            raw=buf.raw
            need(len(raw)==size and hashlib.sha256(raw).hexdigest()==expected_sha
                 and blob(raw)==expected_blob and ident()==before and physical(str(path),True)==path)
            return path,raw
        finally:
            C.memset(buf,0,size)

    def _load(self,name):
        import importlib.util
        import importlib.machinery
        need(name not in self.loaded and name not in sys.modules
             and name in ('owned_stage_c_outer_wire','owned_stage_c_outer_supervisor'))
        self._inventory();path,raw=self._held_source(name)
        spec=importlib.util.spec_from_file_location(name,str(path))
        need(spec is not None and spec.name==name and spec.origin==str(path)
             and type(spec.loader) is importlib.machinery.SourceFileLoader)
        module=importlib.util.module_from_spec(spec)
        sys.modules[name]=module;self.loaded[name]=module
        code=compile(raw,str(path),'exec',dont_inherit=True)
        exec(code,module.__dict__)
        need(module.__name__==name and module.__file__==str(path) and module.__spec__ is spec
             and module.__loader__ is spec.loader and sys.modules.get(name) is module)
        self._inventory();self._held_source(name)
        return module

    def load_parent(self):
        need(self.kind=='parent' and not self.loaded and not self.closed)
        wire=self._load('owned_stage_c_outer_wire')
        supervisor=self._load('owned_stage_c_outer_supervisor')
        return wire,supervisor

    def verify_current(self):
        self._inventory()
        need(set(self.held)==set(self.loaded))
        for name,module in self.loaded.items():
            need(sys.modules.get(name) is module and module.__name__==name
                 and module.__file__==str(self.root/(name+'.py')))
            self._held_source(name)
        need(all(name in self.loaded or name not in sys.modules for name in self._specs))

    def close(self):
        need(not self.closed)
        bad=False
        try:self.verify_current()
        except Exception:bad=True
        for name,module in reversed(tuple(self.loaded.items())):
            if sys.modules.get(name) is module:del sys.modules[name]
            else:bad=True
        for h in reversed(tuple(self.held.values())):
            try:
                if not self._close(h):bad=True
            except Exception:bad=True
        self.loaded.clear();self.held.clear();self.closed=True
        need(not bad and all(name not in sys.modules for name in self._specs)
             and sys.path==self.old_sys_path)



def _actual_own_python_image():
    import ctypes as C
    from ctypes import wintypes as W
    need(os.name=='nt' and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    image=kernel.GetModuleFileNameW;image.restype=W.DWORD
    image.argtypes=[W.HANDLE,W.LPWSTR,W.DWORD]
    buf=C.create_unicode_buffer(32768);n=image(None,buf,len(buf))
    need(0<n<len(buf) and n==len(buf.value))
    actual=physical(str(Path(buf.value)),True)
    expected=physical(str(Path(sys.executable)),True)
    need(actual.name.casefold()=='python.exe' and
         os.path.normcase(str(actual))==os.path.normcase(str(expected)))
    actual_receipt=_actual_stable_receipt(actual,512*1024*1024)
    measured=_actual_stable_receipt(expected,512*1024*1024)
    need(actual_receipt['sha256']==measured['sha256']
         and actual_receipt['identity']==measured['identity'])
    return measured

STARTUP_PROBE_RELPATH='tests/native-fixtures/owned_stage_c_startup_probe.cs'
STARTUP_SOURCE_BLOB='ade4a54027f222c6ca818ff2ac82cf9313accdec'
STARTUP_SOURCE_SHA='e4a0a8e8d0dc28bdc4556f15eff40bc2fb572d409c830447a50030e84a6ae72b'
STARTUP_SOURCE_BYTES=54433
STARTUP_PARTIAL_RELPATH='tests/native-fixtures/owned_stage_c_marker_gate.cs'
STARTUP_PARTIAL_BLOB='3fa77cfdf016c8c913dfbc52d833434f44168a4c'
STARTUP_PARTIAL_SHA='51c3d9e690dd4ad863e0912da7e23777b77e8040d4b60b1ddc83d62f67c8ee49'
STARTUP_PARTIAL_BYTES=32932
STARTUP_SOURCE_PINS={
 'source':(STARTUP_PROBE_RELPATH,STARTUP_SOURCE_BLOB,STARTUP_SOURCE_BYTES,STARTUP_SOURCE_SHA),
 'partial':(STARTUP_PARTIAL_RELPATH,STARTUP_PARTIAL_BLOB,STARTUP_PARTIAL_BYTES,STARTUP_PARTIAL_SHA)}
STARTUP_ACL_SCRIPT=r"""$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Need([bool]$Value) { if (-not $Value) { throw 'refused' } }
function Plain([string]$File,[bool]$Directory) {
    $actual=Get-Item -LiteralPath $File -Force
    Need ($actual.FullName -ceq $File)
    Need (($actual.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0)
    Need ($actual.PSIsContainer -eq $Directory)
}
function ExactRules([string]$File,[bool]$Directory,[System.Security.Principal.SecurityIdentifier]$User,[System.Security.Principal.SecurityIdentifier]$System) {
    $acl=Get-Acl -LiteralPath $File
    Need $acl.AreAccessRulesCanonical
    if ($Directory) {
        Need $acl.AreAccessRulesProtected
        Need ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ceq $User.Value)
    } else { Need (-not $acl.AreAccessRulesProtected) }
    $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
    Need ($rules.Count -eq 2)
    $seen=@{}
    foreach ($rule in $rules) {
        $value=$rule.IdentityReference.Value
        Need (($value -ceq $User.Value) -or ($value -ceq $System.Value))
        Need (-not $seen.ContainsKey($value)); $seen.Add($value,$true)
        Need ($rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow)
        Need ($rule.FileSystemRights -eq [System.Security.AccessControl.FileSystemRights]::FullControl)
        Need ($rule.PropagationFlags -eq [System.Security.AccessControl.PropagationFlags]::None)
        if ($Directory) {
            Need (-not $rule.IsInherited)
            $flags=[System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
            Need ($rule.InheritanceFlags -eq $flags)
        } else {
            Need $rule.IsInherited
            Need ($rule.InheritanceFlags -eq [System.Security.AccessControl.InheritanceFlags]::None)
        }
    }
    Need ($seen.ContainsKey($User.Value) -and $seen.ContainsKey($System.Value))
}
try {
    Need ($env:RUNNER_ENVIRONMENT -eq 'github-hosted')
    Need ($env:RUNNER_OS -eq 'Windows')
    Need ($env:GITHUB_EVENT_NAME -eq 'pull_request')
    Need ($env:GITHUB_REPOSITORY -eq 'muxby/manus-ai-agent')
    Need ($env:MANUS_PUBLIC_OPEN_VERIFIED_SHA -match '^[0-9a-f]{40}$')
    $phase=$env:MANUS_STAGEC_STARTUP_ACL_PHASE
    Need (($phase -ceq 'seal') -or ($phase -ceq 'check'))
    $proof=(Get-Location).ProviderPath
    $temp=$env:RUNNER_TEMP
    Need ((Split-Path -Parent $proof) -ceq $temp)
    Need ((Split-Path -Leaf $proof) -cmatch '^wgc-stage-c-role-compile\.[A-Za-z0-9]+$')
    $root=Join-Path $proof 'startup-csharp'
    Plain $temp $true; Plain $proof $true; Plain $root $true
    $selfSid=([System.Security.Principal.WindowsIdentity]::GetCurrent()).User
    $systemSid=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    Need ($null -ne $selfSid -and $selfSid.Value -cne $systemSid.Value)
    $items=@(Get-ChildItem -LiteralPath $root -Force)
    if ($phase -ceq 'seal') {
        Need ($items.Count -eq 0)
        $newAcl=[System.Security.AccessControl.DirectorySecurity]::new()
        $newAcl.SetOwner($selfSid); $newAcl.SetAccessRuleProtection($true,$false)
        $full=[System.Security.AccessControl.FileSystemRights]::FullControl
        $inherit=[System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
        $none=[System.Security.AccessControl.PropagationFlags]::None
        $allow=[System.Security.AccessControl.AccessControlType]::Allow
        foreach ($sid in @($selfSid,$systemSid)) {
            $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,$full,$inherit,$none,$allow)
            $newAcl.AddAccessRule($rule)
        }
        Set-Acl -LiteralPath $root -AclObject $newAcl
        Need (@(Get-ChildItem -LiteralPath $root -Force).Count -eq 0)
        $receiptName='startup-acl-seal.receipt'; $value='STARTUP_ACL_SEALED'
    } else {
        Need ($items.Count -eq 3)
        $src=Join-Path $root 'owned_stage_c_startup_probe.cs'
        $part=Join-Path $root 'owned_stage_c_marker_gate.cs'
        $exe=Join-Path $root 'owned-stagec-startup.exe'
        Plain $src $false; Plain $part $false; Plain $exe $false
        ExactRules $src $false $selfSid $systemSid
        ExactRules $part $false $selfSid $systemSid
        ExactRules $exe $false $selfSid $systemSid
        $receiptName='startup-acl-check.receipt'; $value='STARTUP_ACL_CHECKED'
    }
    ExactRules $root $true $selfSid $systemSid
    $bytes=[Text.Encoding]::ASCII.GetBytes($value+[char]10)
    $file=[IO.File]::Open((Join-Path $proof $receiptName),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $file.Write($bytes,0,$bytes.Length); $file.Flush() } finally { $file.Dispose() }
    exit 0
} catch { exit 5 }
"""

def _startup_acl_token(phase):
    slots={'seal':('startup-acl-seal.receipt',b'STARTUP_ACL_SEALED\n'),
           'check':('startup-acl-check.receipt',b'STARTUP_ACL_CHECKED\n')}
    need(phase in slots); name,token=slots[phase]
    raw,receipt=_actual_stable_bytes(proof/name,64)
    need(raw==token);return receipt

def run_fixed_startup_acl(phase,marker_inputs):
    global stage
    stage='fixed native startup private DACL '+phase
    need(phase in ('seal','check') and
         physical(str(proof/'startup-csharp'))==proof/'startup-csharp')
    leaf={'seal':'startup-acl-seal.receipt','check':'startup-acl-check.receipt'}[phase]
    absent(proof/leaf);absent(proof/('startup-acl-'+phase+'.log'))
    ps=physical(str(physical(os.environ['SystemRoot'])/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),True)
    before=file_receipt(ps)
    need(type(marker_inputs) is list and len(marker_inputs)>8 and before==marker_inputs[1])
    env=dict(os.environ);need('MANUS_STAGEC_STARTUP_ACL_PHASE' not in env)
    env['MANUS_STAGEC_STARTUP_ACL_PHASE']=phase
    with (proof/('startup-acl-'+phase+'.log')).open('xb') as log:
        result=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',STARTUP_ACL_SCRIPT],
                              cwd=proof,stdout=log,stderr=subprocess.STDOUT,env=env,timeout=60)
    need(physical(str(proof/('startup-acl-'+phase+'.log')),True).stat().st_size<=16384
         and result.returncode==0 and file_receipt(ps)==before)
    return _startup_acl_token(phase)

class FixedNativeStartupFiles:
    def __init__(self,marker_compiler=False):
        import ctypes as C
        from ctypes import wintypes as W
        need(os.name=='nt' and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
             and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
        self.C=C;self.W=W
        need(type(marker_compiler) is bool)
        self.marker_pins={}
        if marker_compiler:
            self.root=physical(str(repo/'tests'/'native-fixtures'))
            self.specs={'marker-a-source':(self.root/'owned_marker_target_a.cs',65536),
                        'marker-b-source':(self.root/'owned_marker_decoy_b.cs',65536),
                        'marker-role-source':(self.root/'owned_marker_stage_c.cs',65536)}
            self.marker_pins={
              'marker-a-source':('2a1b5c451f9587f48623b8f60da36eda8eb5f113',11034,'0bb0bcbaa67aac131c8710108790a6d12fe39422964ffd62949f733af868c2b0'),
              'marker-b-source':('fe9fb258a1c02be8efb2e3c5d9e85754e11d58b2',10228,'13f265c36219c33186bdae5e42cd6d95f74e07642de5741d0682b9a6d09c14ea'),
              'marker-role-source':('a81859629cad2e1f7d28638c1041a658e0a323e2',17451,'69122ba275bd22274b0b64a95aa1a02217a0d2f98c96a248bf16060a9c8c67aa')}
        else:
            self.root=physical(str(proof/'startup-csharp'))
            self.specs={'source':(self.root/'owned_stage_c_startup_probe.cs',65536),
                        'partial':(self.root/'owned_stage_c_marker_gate.cs',65536),
                        'image':(self.root/'owned-stagec-startup.exe',16*1024*1024),
                        'marker':(owned_root/'owned-marker-stage-c.exe',16*1024*1024),
                        'rust':(owned_root/'owned-stagec-rust.exe',512*1024*1024)}
        self.held={};self.identity={};self.receipts={};self.closed=False
        k=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
        H=W.HANDLE;D=W.DWORD;B=W.BOOL;P=C.c_void_p
        class FT(C.Structure):_fields_=[('low',D),('high',D)]
        class FileInfo(C.Structure):
            _fields_=[('attributes',D),('creation',FT),('access',FT),('write',FT),('volume',D),
                      ('size_high',D),('size_low',D),('links',D),('index_high',D),('index_low',D)]
        need(C.sizeof(FT)==8 and C.sizeof(FileInfo)==52 and
             tuple(getattr(FileInfo,n).offset for n,_ in FileInfo._fields_)==(0,4,12,20,28,32,36,40,44,48))
        self.FileInfo=FileInfo
        def bind(name,rest,args):
            fn=getattr(k,name);fn.restype=rest;fn.argtypes=args;return fn
        self.open=bind('CreateFileW',H,[W.LPCWSTR,D,D,P,D,D,H])
        self.info=bind('GetFileInformationByHandle',B,[H,C.POINTER(FileInfo)])
        self.typ=bind('GetFileType',D,[H])
        self.flags=bind('GetHandleInformation',B,[H,C.POINTER(D)])
        self.final=bind('GetFinalPathNameByHandleW',D,[H,W.LPWSTR,D,D])
        self.read=bind('ReadFile',B,[H,P,D,C.POINTER(D),P])
        self.seek=bind('SetFilePointerEx',B,[H,C.c_int64,C.POINTER(C.c_int64),D])
        self.close_handle=bind('CloseHandle',B,[H])
    def _identity(self,key):
        C=self.C;W=self.W;path,_=self.specs[key];h=self.held[key]
        actual=physical(str(path),True)
        f=self.FileInfo();bits=W.DWORD();name=C.create_unicode_buffer(32768)
        n=self.final(h,name,len(name),0)
        need(actual==path and self.typ(h)==1 and self.flags(h,C.byref(bits)) and not(bits.value&1)
             and self.info(h,C.byref(f)) and not(f.attributes&(0x400|0x10)) and f.links==1
             and 0<n<len(name) and n==len(name.value) and name.value.startswith('\\\\?\\')
             and os.path.normcase(name.value[4:])==os.path.normcase(str(path)))
        identity=(f.volume,(f.index_high<<32)|f.index_low,(f.size_high<<32)|f.size_low,
                  (f.creation.high<<32)|f.creation.low,(f.write.high<<32)|f.write.low,f.links)
        need(identity[1]!=0);return identity
    def _measure(self,key):
        need(not self.closed and key in self.held and key in self.specs)
        C=self.C;W=self.W;path,cap=self.specs[key];h=self.held[key]
        native=self._identity(key);size=native[2]
        need(0<size<=cap)
        pin=STARTUP_SOURCE_PINS.get(key)
        marker_pin=self.marker_pins.get(key)
        marker_raw=bytearray() if marker_pin else None
        if pin:need(size==pin[2])
        pos=C.c_int64();need(self.seek(h,0,C.byref(pos),0) and pos.value==0)
        used=0;digest=hashlib.sha256()
        git_digest=hashlib.sha1(('blob '+str(size)+'\0').encode('ascii')) if pin else None
        while used<size:
            maximum=min(1024*1024,size-used);buf=C.create_string_buffer(maximum);n=W.DWORD()
            need(self.read(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            digest.update(buf.raw[:n.value]);used+=n.value
            if marker_raw is not None:marker_raw.extend(buf.raw[:n.value])
            if git_digest is not None:git_digest.update(buf.raw[:n.value])
        extra=C.create_string_buffer(1);n=W.DWORD()
        need(self.read(h,extra,1,C.byref(n),None) and n.value==0 and used==size)
        receipt=file_receipt(path)
        need(receipt['identity'][2]==size and receipt['sha256']==digest.hexdigest() and self._identity(key)==native)
        if pin:need(receipt['sha256']==pin[3] and git_digest.hexdigest()==pin[1])
        if marker_pin:
            expected,length,sha=marker_pin;raw=bytes(marker_raw)
            canonical=raw if blob(raw)==expected else raw.replace(b'\r\n',b'\n')
            need(len(raw)==size and len(canonical)==length and b'\r' not in canonical and b'\0' not in canonical
                 and blob(canonical)==expected and hashlib.sha256(canonical).hexdigest()==sha)
        return native,receipt
    def hold(self,key):
        need(not self.closed and key in self.specs and key not in self.held)
        path,_=self.specs[key];need(physical(str(path),True)==path)
        h=self.open(str(path),0x80000000,1,None,3,0x00200080,None)
        need(type(h) is int and 0<h<2**63 and h not in self.held.values())
        self.held[key]=h
        native,receipt=self._measure(key)
        self.identity[key]=native;self.receipts[key]=receipt
        return receipt
    def verify(self,key):
        need(key in self.identity and key in self.receipts)
        native,receipt=self._measure(key)
        need(native==self.identity[key] and receipt==self.receipts[key])
        return receipt
    def role_receipt(self,key,expected):
        need(key in ('marker','rust') and self.verify(key)==expected)
        v,i,n,c,w,links=self.identity[key]
        return (v,links,i,n,c,w,bytes.fromhex(expected['sha256']))
    def close(self):
        need(not self.closed);bad=False
        for key,h in reversed(tuple(self.held.items())):
            try:
                if not self.close_handle(h):bad=True
            except Exception:bad=True
        self.held.clear();self.identity.clear();self.receipts.clear();self.closed=True
        need(not bad)

def compile_fixed_native_startup(fresh):
    global stage
    stage='fixed fresh native startup source and private compiler provenance'
    need(type(fresh) is dict and exact_marker_compile_current_receipts()==fresh['marker_inputs'])
    canonical={};originals={}
    for key,pin in STARTUP_SOURCE_PINS.items():
        selected=[row for row in stage_c_support_source_seals() if row[0]==pin[0]]
        need(selected==[(*pin,None)])
        raw,before=fixed_stage_c_support_bytes(selected[0])
        need(fresh['support'][pin[0]]==[before,None] and len(raw)==pin[2]
             and blob(raw)==pin[1] and hashlib.sha256(raw).hexdigest()==pin[3])
        canonical[key]=raw;originals[key]=before
    python=_actual_own_python_image()
    root=proof/'startup-csharp';absent(root);root.mkdir(mode=0o700)
    need(physical(str(root))==root and not any(root.iterdir()))
    seal_acl=run_fixed_startup_acl('seal',fresh['marker_inputs'])
    paths={'source':root/'owned_stage_c_startup_probe.cs','partial':root/'owned_stage_c_marker_gate.cs'}
    for key,path in paths.items():
        absent(path)
        with path.open('xb') as f:
            need(f.write(canonical[key])==len(canonical[key]));f.flush();os.fsync(f.fileno())
    hold=FixedNativeStartupFiles()
    try:
        source_receipts={key:hold.hold(key) for key in paths}
        marker,rust=hold.hold('marker'),hold.hold('rust')
        need(all(source_receipts[key]['sha256']==pin[3] and source_receipts[key]['identity'][2]==pin[2]
                 for key,pin in STARTUP_SOURCE_PINS.items())
             and marker==fresh['marker_staged'] and rust==fresh['rust_staged']
             and managed_marker_pe(owned_root/'owned-marker-stage-c.exe')==fresh['marker_entry']
             and native_owned_harness_pe(owned_root/'owned-stagec-rust.exe')==fresh['rust_entry'])
        system=physical(os.environ.get('SystemRoot') or os.environ.get('SYSTEMROOT') or os.environ.get('WINDIR'))
        program=physical(os.environ.get('ProgramFiles(x86)') or os.environ.get('PROGRAMFILES(X86)'))
        refs=physical(str(program/'Reference Assemblies'/'Microsoft'/'Framework'/'.NETFramework'/'v4.8'))
        csc=physical(str(system/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe'),True)
        references=[physical(str(refs/name),True) for name in
                    ('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll')]
        trusted=[file_receipt(p) for p in [csc,*references]]
        need(trusted==[fresh['marker_inputs'][0],*fresh['marker_inputs'][2:8]]
             and exact_marker_compile_current_receipts()==fresh['marker_inputs'])
        output=root/'owned-stagec-startup.exe';absent(output)
        absent(proof/'startup-compiler.log')
        stage='direct exact native startup WinExe compile only'
        args=[str(csc),'/noconfig','/nostdlib+','/target:winexe','/platform:x64',
              '/main:Manus.OwnedMarkerDiagnostic.FixedNativeStartupChecker','/optimize+','/warnaserror+','/out:'+str(output)]
        args+=['/reference:'+str(ref) for ref in references]+[str(paths['source']),str(paths['partial'])]
        with (proof/'startup-compiler.log').open('xb') as log:
            result=subprocess.run(args,cwd=root,stdout=log,stderr=subprocess.STDOUT,timeout=120)
        if result.returncode!=0:
            need(physical(str(proof/'startup-compiler.log'),True).stat().st_size<=1024*1024)
            need(False)
        image_receipt=hold.hold('image')
        entry=managed_marker_pe(output)
        need(physical(str(proof/'startup-compiler.log'),True).stat().st_size<=1024*1024
             and sorted(p.name for p in root.iterdir())==['owned-stagec-startup.exe','owned_stage_c_marker_gate.cs','owned_stage_c_startup_probe.cs']
             and all(hold.verify(key)==source_receipts[key] for key in paths) and hold.verify('image')==image_receipt
             and [file_receipt(p) for p in [csc,*references]]==trusted
             and exact_marker_compile_current_receipts()==fresh['marker_inputs']
             and all(fixed_stage_c_support_bytes((*pin,None))==(canonical[key],originals[key])
                     for key,pin in STARTUP_SOURCE_PINS.items()))
        check_acl=run_fixed_startup_acl('check',fresh['marker_inputs'])
        need(all(hold.verify(key)==source_receipts[key] for key in paths) and hold.verify('image')==image_receipt
             and managed_marker_pe(output)==entry and _actual_own_python_image()==python)
        value={'version':2,'source_original':originals['source'],'source':source_receipts['source'],
               'partial_original':originals['partial'],'partial':source_receipts['partial'],
               'image':image_receipt,'entry':entry,'compiler_inputs':trusted,'python':python,
               'marker':marker,'rust':rust,
               'acl_seal':seal_acl,'acl_check':check_acl}
        raw=json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
        need(0<len(raw)<=65536)
        seal=proof/'native-startup-compile-seal.json';absent(seal)
        with seal.open('xb') as f:
            need(f.write(raw)==len(raw));f.flush();os.fsync(f.fileno())
        current,receipt=_actual_stable_bytes(seal,65536)
        need(current==raw and all(hold.verify(key)==source_receipts[key] for key in paths) and hold.verify('image')==image_receipt)
        print('PASS: fresh fixed signed-reference native startup comparator WinExe compiled and held; no comparator executed.',flush=True)
        return hold,value,receipt
    except BaseException:
        hold.close()
        raise

def verify_fixed_native_startup(hold,value,receipt):
    need(type(hold) is FixedNativeStartupFiles and not hold.closed
         and type(value) is dict and value['version']==2)
    current,seen=_actual_stable_bytes(proof/'native-startup-compile-seal.json',65536)
    raw=json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
    need(current==raw and seen==receipt
         and all(hold.verify(key)==value[key] for key in ('source','partial','image'))
         and managed_marker_pe(proof/'startup-csharp'/'owned-stagec-startup.exe')==value['entry']
         and _startup_acl_token('seal')==value['acl_seal'] and _startup_acl_token('check')==value['acl_check'])

def run_actual_child_pure():
    # The full checker is never a contained child in this standalone
    # startup diagnostic. No retained child/host module is executable here.
    need(False)

# Closed nonpositive fixed first-paint observation; no raw identities/digests.
def checked_localization_observation(value):
    try:
        queries=('not_run','call','false','length','exact')
        steps=('not_run','poll_child','poll_stdout','poll_stderr','poll_deadline','poll_wait',
            'phase_read','phase_auth','phase_fault','phase_child','phase_counts','phase_post_count_live',
            'phase_count_mismatch','phase_membership','phase_post_membership_live',
            'phase_membership_mismatch','marker_grant','marker_grant_close','final_owned_marker_paint')
        member_steps=('phase_membership','phase_post_membership_live','phase_membership_mismatch')
        reasons=('not_run','account_query','zero_ok','zero_total_range','zero_exact_mismatch',
            'active_wait','active_timeout','watcher_unjoined')
        members=('not_run','call','false','length','shape','mismatch','matched','exact')
        def member(v,allowed):return type(v) is str and v in allowed
        def bucket(v):return (type(v) is int and 0<=v<=16) or (type(v) is str and v=='over16')
        def counts(v):
            if type(v) is not dict or set(v)!={'query','total','active','terminated'} or not member(v['query'],queries):return False
            return all(bucket(v[k]) if v['query']=='exact' else v[k] is None for k in ('total','active','terminated'))
        if type(value) is not dict or set(value)!={'phase','step','samples','cleanup_counts','cleanup_reason','paint_wait','fault'}:return None
        p=value['phase'];step=value['step'];samples=value['samples'];cc=value['cleanup_counts'];reason=value['cleanup_reason']
        if (type(p) is not int or p not in (0,1,2) or not member(step,steps) or (p==0)!=(step=='not_run')
                or type(samples) is not list or len(samples)!=2 or not counts(cc) or not member(reason,reasons)):return None
        wait=value['paint_wait'];fault=value['fault']
        if not member(wait,('not_run','signaled','failed','unexpected','exception')):return None
        if type(fault) is not dict or set(fault)!={'state','stage'}:return None
        fs=fault['state'];fc=fault['stage']
        if not member(fs,('not_run','unavailable','invalid','authenticated')):return None
        codes='ack_read ack_auth ack_eof ack_postguard granted_roles a_preflight a_write a_close a_resume a_read a_parse a_attest a_reattest b_preflight b_write b_close b_resume b_read b_parse b_attest final_reattest final_roles final_verify'.split()
        if (fs=='authenticated' and not member(fc,codes)) or (fs!='authenticated' and fc is not None):return None
        expected={'query':'exact','total':4,'active':4,'terminated':0}
        for i,s in enumerate(samples,1):
            if type(s) is not dict or set(s)!={'phase','authenticated','counts','bounded','membership','continuation'}:return None
            v=s['counts'];m=s['membership'];auth=s['authenticated'];bounded=s['bounded'];grant=s['continuation']
            if (type(s['phase']) is not int or s['phase']!=i or type(auth) is not bool or type(bounded) is not bool
                    or not counts(v) or not member(m,members)
                    or not member(grant,('not_run','attempted','written','closed') if i==1 else ('not_run',))):return None
            if (not auth or i>p) and (v['query']!='not_run' or bounded or m!='not_run' or grant!='not_run'):return None
            if i>p and auth:return None
            if bounded and v['query']!='exact':return None
            if m!='not_run' and not (auth and bounded and v==expected):return None
            if grant!='not_run' and m!='exact':return None
            if i<p and not (m=='exact' and grant=='closed'):return None
            if i==p:
                if m!='not_run' and step not in (*member_steps,'marker_grant','marker_grant_close','final_owned_marker_paint'):return None
                if m in ('call','false','length','shape') and step!='phase_membership':return None
                if m=='matched' and step!='phase_post_membership_live':return None
                if m=='mismatch' and step not in member_steps[1:]:return None
                if step=='phase_count_mismatch' and not (bounded and v!=expected and m=='not_run'):return None
                if step=='phase_membership_mismatch' and m!='mismatch':return None
                if i==1:
                    if (m=='exact')!=(step in ('marker_grant','marker_grant_close')):return None
                    if step=='marker_grant' and grant not in ('not_run','attempted','written'):return None
                    if step=='marker_grant_close' and grant not in ('written','closed'):return None
                if i==2 and ((m=='exact')!=(step=='final_owned_marker_paint') or step in ('marker_grant','marker_grant_close')):return None
        if step=='final_owned_marker_paint' and p!=2:return None
        if wait!='not_run' and not (p==2 and step=='poll_wait' and not samples[1]['authenticated']):return None
        if p==2 and step=='poll_wait' and wait=='not_run':return None
        if (step=='phase_fault' or wait=='signaled') and fs=='not_run':return None
        if fs!='not_run' and not (p==2 and not samples[1]['authenticated'] and
                ((step=='phase_fault' and wait=='not_run') or (step=='poll_wait' and wait=='signaled'))):return None
        exact_initial=samples[0]['membership']=='exact'
        exact_cleanup=cc=={'query':'exact','total':4,'active':0,'terminated':0}
        if reason=='zero_exact_mismatch' and not (exact_initial and cc['query']=='exact' and cc['active']==0 and not exact_cleanup):return None
        if exact_initial and (reason=='zero_total_range' or (reason=='zero_ok' and not exact_cleanup)):return None
        return json.dumps(value,sort_keys=True,separators=(',',':'))
    except Exception:return None

def run_actual_parent_outer():
    global stage
    stage='actual parent supported desktop and fresh compiler preflight'
    verify_supported_actual_host_desktop()
    fresh=_actual_parent_fresh_compiler_state(False)
    hold,startup,compiler_receipt=compile_fixed_native_startup(fresh)
    try:
        body,parent_receipt=make_parent_actual_seal_after_fresh_compile(hold,startup,compiler_receipt)
        seal_before=_actual_parent_fresh_compiler_state(False)
        need(_actual_own_python_image()==body['private']['python']
             and body['private']['bootstrap']==_actual_exact_staged_bootstrap_receipt()
             and body['private']['bootstrap']==seal_before['support']['tests/native-fixtures/owned_stage_c_outer_child.py'][1]
             and seal_before['support'][STARTUP_PROBE_RELPATH]==[startup['source_original'],None]
             and seal_before['support'][STARTUP_PARTIAL_RELPATH]==[startup['partial_original'],None]
             and startup['marker']==seal_before['marker_staged'] and startup['rust']==seal_before['rust_staged'])
        verify_fixed_native_startup(hold,startup,compiler_receipt)
        modules=FixedActualModules('parent')
        close_attempted=False
        try:
            stage='exact parent outer-wire and supervisor source'
            wire,supervisor=modules.load_parent()
            modules.verify_current()
            verify_fixed_native_startup(hold,startup,compiler_receipt)
            stage='fixed passive role image receipts'
            marker=hold.role_receipt('marker',startup['marker']);rust=hold.role_receipt('rust',startup['rust'])
            stage='hard-bounded fixed owned marker first paint'
            try:
                outcome=supervisor.run_fixed_outer_localization(
                    proof,owned_root,body['private']['python'],body['private']['checker'],parent_receipt,
                    startup['source'],startup['partial'],startup['image'],compiler_receipt,body['private']['role-compile'],
                    body['private']['acl-seal'],body['private']['acl-check'],startup['marker'],startup['rust'],marker,rust)
            except Exception as refused:
                stage='startup boundary validation'
                need(type(refused) is supervisor.FixedBoundaryRefusal
                     and type(refused.stage) is str and type(refused.clock) is str
                     and refused.stage in ('not_run','entry_guard','clock_metadata','clock_kind','fixed_roots',
                         'file_receipts','source_pin','environment','native_layout','native_bindings','parent_image',
                         'qpc_frequency','qpc_low','qpc_sample','qpc_high','qpc_bracket','deadline_setup',
                         'native_scope_entered','contained_cleanup','contained_result','unclassified')
                     and refused.clock in ('not_run','qpc','tick64','other'))
                stage='startup boundary module close'
                close_attempted=True;modules.close()
                stage='startup boundary retained close'
                hold.close()
                print('Owned Stage C native startup boundary refusal: '+refused.stage+'; clock '+refused.clock,flush=True)
                stage='startup closed boundary refusal'
                need(False)
            stage='startup outcome validation'
            need(type(outcome) is supervisor.FixedLocalizationOutcome
                 and outcome.accepted is False and type(outcome.cleanup_mask) is int
                 and type(outcome.stage) is str and 0<=outcome.cleanup_mask<=255)
            closed=frozenset(('held_parent_source_and_image','outer_private_job',
                'original_checker_suspended','fixed_owned_marker_paint'))
            need(outcome.stage in closed)
            stage='startup retained post-proof'
            verify_fixed_native_startup(hold,startup,compiler_receipt)
            need(hold.role_receipt('marker',startup['marker'])==marker and hold.role_receipt('rust',startup['rust'])==rust)
            stage='startup retained close'
            hold.close()
            stage='startup module close'
            close_attempted=True;modules.close()
            print('Owned Stage C MARKER paint refusal: '+outcome.stage+'; cleanup mask '+str(outcome.cleanup_mask),flush=True)
            if outcome.stage=='fixed_owned_marker_paint':
                observation=checked_localization_observation(outcome.phase_diagnostic)
                if observation is None:
                    print('Owned Stage C localization observation unavailable.',flush=True)
                else:
                    print('Owned Stage C localization observation: '+observation,flush=True)
            stage='fixed marker paint refused; no actual positive evidence'
            need(False)
        finally:
            if not close_attempted:
                close_attempted=True
                try:modules.close()
                except Exception:
                    stage='startup module close refusal'
                    raise
    finally:
        if not hold.closed:
            try:hold.close()
            except Exception:
                stage='startup retained close refusal'
                raise
    need(False)

def final_actual_only_passive():
    # Explicitly unreachable positive actual final in this separate
    # diagnostic domain, even if every suspended count matched.
    global stage
    stage='fixed marker paint has no positive actual final'
    need(False)


phase=''
try:
    need(len(sys.argv) in (4,5))
    phase=sys.argv[2]
    need(phase in ('pre','metadata','rust','rust-failure','roles','actual-parent','actual-child','actual-final'))
    need((phase=='rust-failure' and len(sys.argv)==5) or (phase!='rust-failure' and len(sys.argv)==4))
    if phase=='actual-child':
        # The exact full checker must never start inside the private cap4.
        need(sys.flags.no_site==1)
        raise SystemExit(1)
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    proof=physical(str(Path(sys.argv[1])))
    need(proof.parent==temp and re.fullmatch(r'wgc-stage-c-role-compile\.[A-Za-z0-9]+',proof.name))
    owned_root=physical(str(Path(sys.argv[3])))
    need(owned_root.parent==temp and owned_root!=proof and re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',owned_root.name))
    repo=physical(str(Path.cwd()))
    need(not proof.is_relative_to(repo) and not owned_root.is_relative_to(repo))
    app_manifest=physical(str(repo/'src-tauri'/'Cargo.toml'),True)
    preview_manifest=physical(str(repo/'src-tauri'/'windows-window-preview'/'Cargo.toml'),True)
    target_root=app_manifest.parent/'target'
    # Only the separately compiled fixed native WinExe is contained.
    # The full Python checker is parent/compiler only.
    import subprocess # parent/compiler phases only, after contained refusal
    stage='sterile source and allowed output roots'
    config_gate()
    inventory_phase={'roles':'rust','rust-failure':'metadata','actual-parent':'rust','actual-final':'final'}.get(phase,phase)
    source_inventory(inventory_phase)
    if phase=='pre':
        need(not any(owned_root.iterdir()))
        verify_supported_actual_host_desktop()
        print('PASS: exact 839-file physical source, fresh output roots and passive supported hosted desktop; no role launched.')
    elif phase=='metadata':
        stage='exact locked Windows package graph'
        metadata()
        print('PASS: exact locked Windows-preview package graph; no product build.')
    elif phase=='rust':
        stage='fresh x64 GUI-subsystem Rust preview unit harness compile only'
        metadata()
        binary=inspect_harness()
        with (proof/'rust-harness-identity.json').open('x',encoding='utf-8') as f: json.dump(file_receipt(binary),f,sort_keys=True)
        print('PASS: actual fresh cfg(test) fixed-role Windows preview harness has native GUI subsystem 2; no Rust tests or executable run.')
    elif phase=='rust-failure':
        # Only invoked by the shell's original nonzero cargo status; never
        # a successful transition into Rust artifact, C# or copy acceptance.
        stage='bounded exact nonzero Rust compiler diagnostic receipt'
        need(re.fullmatch(r'[1-9][0-9]{0,2}',sys.argv[4]) and 1<=int(sys.argv[4])<=255)
        rc=int(sys.argv[4])
        meta_before=file_receipt(proof/'meta.json')
        m=metadata()
        diagnostic=classify_fixed_rust_compile_failure(rc,m)
        # Same current exact source and locked graph; optional target root
        # is failure-only, never used by successful rust/final acceptance.
        config_gate();source_inventory('metadata')
        need(file_receipt(proof/'meta.json')==meta_before and metadata()==m
             and file_receipt(proof/'meta.json')==meta_before)
        print('Rust compile failure receipt: '+json.dumps(diagnostic,sort_keys=True,separators=(',',':')),flush=True)
        raise SystemExit(1)
    elif phase=='roles':
        compile_fixed_roles_only()
    elif phase=='actual-parent':
        run_actual_parent_outer()
    elif phase=='actual-final':
        final_actual_only_passive()
    else:
        need(False)
except Exception:
    if phase=='actual-child':raise SystemExit(1) from None
    raise SystemExit('FAIL: '+stage) from None
