"""Exact exclusive Windows-native attachment CI proof directory creation."""
import os
from pathlib import Path
import stat
import sys

PHASES=frozenset(('package','vault'))

class ProofDirectoryRefused(Exception):
    pass

def require(ok):
    if not ok:raise ProofDirectoryRefused()

def absolute_literal(value):
    require(type(value) is str and 0<len(value)<=32768 and not any(x in ('.','..') for x in value.replace('\\','/').split('/')))
    path=Path(value)
    require(path.is_absolute())
    return path

def ordinary_directory(path):
    info=path.lstat()
    require(stat.S_ISDIR(info.st_mode) and not (getattr(info,'st_file_attributes',0)&0x400))
    return info

def physical_parent(value):
    root=absolute_literal(value)
    require(root==root.resolve(strict=True))
    # Never permit a symlink/junction/reparse ancestor, even when resolve()
    # produces a readable directory. Collect exact identity of the chain.
    chain=[]
    for path in (root,*root.parents):
        st=ordinary_directory(path)
        chain.append((path,st.st_dev,st.st_ino))
    return root,tuple(chain)

def create_owned(root_value,converted_value,phase):
    require(phase in PHASES)
    root,before=physical_parent(root_value)
    expected=root/('manus-attachment-verbatim-'+phase+'-proof')
    converted=absolute_literal(converted_value)
    require(converted==expected and converted.parent==root)
    # Exclusive creation: no reuse, unlink, directory traversal or replacing
    # an existing path. Python uses native mkdir on Windows; mode 0700 is
    # restrictive on interpreters supporting Windows ACL mode semantics.
    # Other Windows versions inherit the disposable runner temp ACL.
    require(not os.path.lexists(expected))
    expected.mkdir(mode=0o700,parents=False,exist_ok=False)
    first=ordinary_directory(expected)
    require(expected.resolve(strict=True)==expected and not any(expected.iterdir()))
    _,after=physical_parent(root_value)
    second=ordinary_directory(expected)
    require(before==after and (first.st_dev,first.st_ino)==(second.st_dev,second.st_ino))
    require(not any(expected.iterdir()))
    return expected

def main():
    try:
        require(os.name=='nt' and os.environ.get('RUNNER_OS')=='Windows' and len(sys.argv)==3)
        create_owned(os.environ['RUNNER_TEMP'],sys.argv[2],sys.argv[1])
    except Exception:
        raise SystemExit('FAIL: exact native Windows proof directory refused.') from None

if __name__=='__main__':main()
