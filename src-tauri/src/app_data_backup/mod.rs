//! Резервные копии данных приложений iPhone: откат версии с сохранением
//! данных, «Сохранить данные в файл» (.signumapp), импорт .signumapp и
//! .imazingapp. Подробности и ограничения — docs/app-data-backup.md.

pub mod archive;
pub mod keybag;
pub mod mbfile;
pub mod package;
pub mod device;
