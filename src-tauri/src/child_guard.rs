//! Дочерние процессы помощников (ipatool, anisette, sapsigner, zsign).
//!
//! На Windows убийство процесса не трогает его детей: после отмены входа
//! ipatool.exe умирал, а запущенный им anisette.exe оставался жить и держал
//! файлы комплекта. Поэтому каждый движок запускается приостановленным,
//! сразу попадает в Job Object с JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE и только
//! потом продолжает работу: всё, что он породит, окажется в том же задании.
//! TerminateJobObject при отмене/таймауте и закрытие хендла задания (Drop)
//! гасят всё дерево. Службы Windows (Apple Mobile Device Service) запускает
//! SCM, а не наш процесс, — в задание они не попадают.
//!
//! Здесь же — синхронное ожидание вывода с ограничением по времени для
//! помощников, которые раньше ждали `output()` без таймаута.

use std::io::Read;
use std::process::{Child, Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// CREATE_SUSPENDED: процесс стартует с остановленным главным потоком, пока
/// его не поместят в задание (`attach_suspended`).
#[cfg(target_os = "windows")]
pub(crate) const CREATE_SUSPENDED: u32 = 0x0000_0004;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
mod win {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, OpenThread, ResumeThread, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        THREAD_SUSPEND_RESUME,
    };

    /// Job Object: всё дерево процессов движка. Хендл хранится как usize —
    /// сырой указатель не Send.
    pub(crate) struct ProcessJob {
        handle: usize,
    }

    impl ProcessJob {
        pub(crate) fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) == 0
                {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self {
                    handle: handle as usize,
                })
            }
        }

        /// Поместить процесс (по хендлу) в задание.
        pub(crate) fn assign_handle(&self, process: HANDLE) -> bool {
            unsafe { AssignProcessToJobObject(self.handle as HANDLE, process) != 0 }
        }

        /// Поместить процесс (по PID) в задание.
        pub(crate) fn assign_pid(&self, pid: u32) -> bool {
            unsafe {
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if process.is_null() {
                    return false;
                }
                let ok = self.assign_handle(process);
                CloseHandle(process);
                ok
            }
        }

        /// Убить всё дерево процессов задания.
        pub(crate) fn terminate(&self) {
            unsafe {
                TerminateJobObject(self.handle as HANDLE, 1);
            }
        }
    }

    impl Drop for ProcessJob {
        fn drop(&mut self) {
            // KILL_ON_JOB_CLOSE: закрытие последнего хендла гасит всех, кто
            // ещё остался в задании.
            unsafe {
                CloseHandle(self.handle as HANDLE);
            }
        }
    }

    /// Возобновить потоки процесса, запущенного с CREATE_SUSPENDED. У такого
    /// процесса ровно один (главный) поток; tokio/std не отдают его хендл,
    /// поэтому находим его через снимок потоков.
    pub(crate) fn resume_suspended(pid: u32) -> bool {
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
            if snapshot.is_null() || snapshot == INVALID_HANDLE_VALUE {
                return false;
            }
            let mut entry: THREADENTRY32 = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
            let mut resumed = false;
            let mut more = Thread32First(snapshot, &mut entry) != 0;
            while more {
                if entry.th32OwnerProcessID == pid {
                    let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                    if !thread.is_null() {
                        if ResumeThread(thread) != u32::MAX {
                            resumed = true;
                        }
                        CloseHandle(thread);
                    }
                }
                entry.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
                more = Thread32Next(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
            resumed
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) use win::ProcessJob;

/// Заглушка для macOS/Linux: там дерево гасится группой процессов.
#[cfg(not(target_os = "windows"))]
pub(crate) struct ProcessJob;

#[cfg(not(target_os = "windows"))]
impl ProcessJob {
    pub(crate) fn terminate(&self) {}
}

/// Процесс запущен с CREATE_SUSPENDED: создать задание, поместить процесс в
/// него и возобновить. Если задание создать не удалось, процесс всё равно
/// продолжает работу (без задания — как раньше). Ошибка — только если процесс
/// не удалось возобновить: тогда вызывающий должен его убить.
#[cfg(target_os = "windows")]
pub(crate) fn attach_suspended(pid: u32) -> Result<Option<ProcessJob>, String> {
    let job = ProcessJob::new().filter(|job| job.assign_pid(pid));
    if win::resume_suspended(pid) {
        Ok(job)
    } else {
        if let Some(job) = &job {
            job.terminate();
        }
        Err(format!(
            "не удалось возобновить процесс {pid}: {}",
            std::io::Error::last_os_error()
        ))
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn attach_suspended(_pid: u32) -> Result<Option<ProcessJob>, String> {
    Ok(None)
}

pub(crate) fn terminate(job: &Option<ProcessJob>) {
    if let Some(job) = job {
        job.terminate();
    }
}

#[derive(Debug)]
pub(crate) enum WaitError {
    Spawn(std::io::Error),
    Io(std::io::Error),
    TimedOut,
}

fn spawn_reader<R: Read + Send + 'static>(source: Option<R>) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    match source {
        Some(mut source) => {
            std::thread::spawn(move || {
                let mut buffer = Vec::new();
                let _ = source.read_to_end(&mut buffer);
                let _ = tx.send(buffer);
            });
        }
        None => {
            let _ = tx.send(Vec::new());
        }
    }
    rx
}

fn kill_tree(job: &Option<ProcessJob>, child: &mut Child) {
    terminate(job);
    let _ = child.kill();
    let _ = child.wait();
}

/// `Command::output()` с ограничением по времени: по истечении `timeout`
/// процесс (и на Windows всё его дерево) убивается. `input` пишется в stdin
/// отдельным потоком, пока stdout/stderr читаются, — иначе обе стороны могли
/// встать на полных трубах. На Windows флаги создания задаются здесь
/// (CREATE_NO_WINDOW | CREATE_SUSPENDED), прежние перезаписываются.
pub(crate) fn output_with_timeout(
    command: &mut Command,
    input: Option<Vec<u8>>,
    timeout: Duration,
) -> Result<Output, WaitError> {
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
    }
    let mut child = command.spawn().map_err(WaitError::Spawn)?;
    let job = match attach_suspended(child.id()) {
        Ok(job) => job,
        Err(error) => {
            kill_tree(&None, &mut child);
            return Err(WaitError::Io(std::io::Error::other(error)));
        }
    };
    let writer = match (input, child.stdin.take()) {
        (Some(payload), Some(mut stdin)) => Some(std::thread::spawn(move || {
            use std::io::Write as _;
            // stdin закрывается в конце потока → EOF для помощника.
            stdin.write_all(&payload).is_ok()
        })),
        _ => None,
    };
    let stdout = spawn_reader(child.stdout.take());
    let stderr = spawn_reader(child.stderr.take());
    let deadline = Instant::now() + timeout;
    let mut pause = Duration::from_millis(1);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(error) => {
                kill_tree(&job, &mut child);
                return Err(WaitError::Io(error));
            }
        }
        if Instant::now() >= deadline {
            kill_tree(&job, &mut child);
            return Err(WaitError::TimedOut);
        }
        std::thread::sleep(pause);
        pause = (pause * 2).min(Duration::from_millis(25));
    };
    // Помощник вышел; оставшиеся после него внуки держали бы концы труб.
    terminate(&job);
    let grace = Duration::from_secs(2);
    let stdout = stdout.recv_timeout(grace).unwrap_or_default();
    let stderr = stderr.recv_timeout(grace).unwrap_or_default();
    if let Some(writer) = writer {
        let _ = writer.join();
    }
    Ok(Output {
        status,
        stdout,
        stderr,
    })
}
