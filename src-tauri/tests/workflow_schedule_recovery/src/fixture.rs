use std::{
    fs::{self,OpenOptions},
    io::{self,Write},
    os::unix::fs::{DirBuilderExt,OpenOptionsExt,PermissionsExt},
    path::{Path,PathBuf},
};
use uuid::{Uuid,Variant};

/// Only an exclusively created synthetic scratch directory. The child helper
/// accepts a fixed marker from its actual parent's controlled test environment,
/// not a user profile or arbitrary database path.
pub(crate) struct FixtureDir{
    path:PathBuf,
    nonce:Uuid,
}
impl FixtureDir{
    pub(crate) fn new()->io::Result<Self>{
        let parent=std::env::temp_dir().canonicalize()?;
        let path=parent.join(format!("workflow-schedule-qa-{}",Uuid::new_v4()));
        fs::DirBuilder::new().mode(0o700).create(&path)?;
        let nonce=Uuid::new_v4();
        let mut marker=OpenOptions::new().write(true).create_new(true).mode(0o600).open(path.join("fixture.marker"))?;
        marker.write_all(nonce.to_string().as_bytes())?;
        marker.sync_all()?;
        Ok(Self{path,nonce})
    }
    pub(crate) fn db(&self)->PathBuf{self.path.join("fixture.sqlite3")}
    pub(crate) fn path(&self)->&Path{&self.path}
    pub(crate) fn nonce(&self)->Uuid{self.nonce}
    pub(crate) fn from_owned_child(path:&Path,nonce:Uuid)->io::Result<Self>{
        let bad=||io::Error::new(io::ErrorKind::InvalidInput,"not an exact owned synthetic fixture");
        let parent=std::env::temp_dir().canonicalize()?;
        let name=path.file_name().and_then(|p|p.to_str()).ok_or_else(bad)?;
        let suffix=name.strip_prefix("workflow-schedule-qa-").ok_or_else(bad)?;
        let id=Uuid::parse_str(suffix).map_err(|_|bad())?;
        if id.get_version_num()!=4||id.get_variant()!=Variant::RFC4122||id.to_string()!=suffix||
            nonce.get_version_num()!=4||nonce.get_variant()!=Variant::RFC4122||
            path.parent()!=Some(parent.as_path())||path.canonicalize()?!=path{
            return Err(bad());
        }
        let dir=fs::symlink_metadata(path)?;
        if !dir.is_dir()||dir.permissions().mode()&0o777!=0o700{return Err(bad());}
        for name in ["fixture.marker","fixture.sqlite3"]{
            let meta=fs::symlink_metadata(path.join(name))?;
            if !meta.is_file()||meta.permissions().mode()&0o777!=0o600{return Err(bad());}
        }
        let marker=path.join("fixture.marker");
        if fs::metadata(&marker)?.len()!=36||fs::read_to_string(marker)?!=nonce.to_string(){return Err(bad());}
        Ok(Self{path:path.to_owned(),nonce})
    }
}
