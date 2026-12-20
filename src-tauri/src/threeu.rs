//! 3uFPSync (бета): авторизация iPhone через серверы 3uTools (AirFair sync)
//! и пересборка SINF зашифрованного IPA под ключ 3u — после этого iPhone
//! считает приложение купленным, и переустанавливать его каждые 7 дней не нужно.

use aes::cipher::crypto_common::generic_array::GenericArray;
use aes::cipher::{block_padding::NoPadding, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use aes::Aes128;
use idevice::afc::{opcode::AfcFopenMode, AfcClient};
use idevice::lockdown::LockdownClient;
use idevice::provider::IdeviceProvider;
use idevice::usbmuxd::{Connection, UsbmuxdAddr};
use idevice::IdeviceService;
use std::collections::HashMap;
use std::io::{BufReader, Cursor, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const ENDPOINT: &str = "https://a2-s.3u.com?pc_vs=9.01.010";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAGIC: u32 = 0x3546_7891;
const STEP2_REQUEST: u16 = 0x64d2;
const STEP2_RESPONSE: u16 = 0x64cb;
const STEP3_REQUEST: u16 = 0x64cc;
const STEP3_RESPONSE: u16 = 0x64cd;
const STEP3_ERROR: u16 = 0x64cf;
const STEP3_ERROR_CODE: u16 = 0x64c9;
const MAX_ATC_FRAME: usize = 16 * 1024 * 1024;
const CREDENTIAL_HEX: &str = "c1f2fa8a9545286ebdc7dc59efc4ca3e";
const TARGET_USER: [u8; 4] = [0xE3, 0xCF, 0xAE, 0x50];
const TARGET_KEY: [u8; 4] = [0x00, 0x00, 0x00, 0x02];
const TARGET_BUYER: &str = "Anonymous";
const NOT_C1F2: &str = "NOT_C1F2";

fn le_u16(b: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([b[off], b[off + 1]])
}

fn le_u32(b: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

fn be_u32(b: &[u8], off: usize) -> u32 {
    u32::from_be_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

/// CRC-16/XMODEM (binascii.crc_hqx(data, 0)).
pub fn crc16(data: &[u8]) -> u16 {
    let mut crc: u16 = 0;
    for &b in data {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x1021
            } else {
                crc << 1
            };
        }
    }
    crc
}

pub fn is_keybag_mismatch(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("fairplay keybag")
        || lower.contains("matching key")
        || lower.contains("keybag")
        || lower.contains("fairplay")
        || lower.contains("e8008018")
}

// ── AirFair PackType ────────────────────────────────────────────────────────

fn make_pack(region: &[u8], kind: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + region.len());
    out.extend_from_slice(&MAGIC.to_le_bytes());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&crc16(region).to_le_bytes());
    out.extend_from_slice(&(region.len() as u32).to_le_bytes());
    out.extend_from_slice(region);
    out
}

#[derive(Debug)]
struct Pack {
    kind: u16,
    payload: Vec<u8>,
    crc_matches: bool,
}

fn parse_pack(data: &[u8]) -> Result<Pack, String> {
    if data.len() < 12 {
        return Err("3u: ответ слишком короткий".into());
    }
    if le_u32(data, 0) != MAGIC {
        return Err("3u: неверный формат ответа сервера авторизации".into());
    }
    let kind = le_u16(data, 4);
    let crc = le_u16(data, 6);
    let len = le_u32(data, 8) as usize;
    if len == 0 || data.len() < 12 + len {
        return Err("3u: ответ сервера авторизации обрезан".into());
    }
    let payload = data[12..12 + len].to_vec();
    let crc_matches = crc16(&payload) == crc;
    Ok(Pack { kind, payload, crc_matches })
}

fn normalized_udid_hex(raw: &str) -> Option<String> {
    let hex: String = raw.trim().chars().filter(|&c| c != '-').collect();
    if hex.is_empty() || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(hex)
}

fn step2_region(udid_hex: &str) -> Vec<u8> {
    let ascii = udid_hex.as_bytes();
    let mut out = Vec::with_capacity(4 + ascii.len());
    out.extend_from_slice(&(ascii.len() as u32).to_le_bytes());
    out.extend_from_slice(ascii);
    out
}

#[derive(Debug)]
struct Step2 {
    value: u32,
    grappa: Vec<u8>,
}

fn parse_step2_response(resp: &[u8]) -> Result<Step2, String> {
    if resp.len() >= 6 && le_u32(resp, 0) == MAGIC && resp[4] == 0xC9 {
        return Err(format!("3u: сервер вернул код ошибки 0x{:02x}", resp[5]));
    }
    let pack = parse_pack(resp)?;
    if pack.kind != STEP2_RESPONSE {
        return Err(format!("3u: неожиданный тип ответа шага 2 (0x{:04x})", pack.kind));
    }
    if pack.payload.len() < 8 {
        return Err("3u: ответ шага 2 слишком короткий".into());
    }
    let value = le_u32(&pack.payload, 0);
    let grappa_len = le_u32(&pack.payload, 4) as usize;
    if grappa_len == 0 || 8 + grappa_len > pack.payload.len() {
        return Err("3u: неверная длина Grappa".into());
    }
    Ok(Step2 {
        value,
        grappa: pack.payload[8..8 + grappa_len].to_vec(),
    })
}

fn push_field(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(bytes);
}

#[allow(clippy::too_many_arguments)]
fn build_step3_region(
    device_type: u32,
    key_type_support: u32,
    step2_value: u32,
    udid_hex: &str,
    cert: &[u8],
    ready_grappa: &[u8],
    rq: &[u8],
    rq_sig: &[u8],
) -> Result<Vec<u8>, String> {
    let hex = normalized_udid_hex(udid_hex).ok_or("3u: некорректный UDID устройства")?;
    if hex.len() % 2 != 0 {
        return Err("3u: UDID нечётной длины".into());
    }
    let mut udid_bytes = Vec::with_capacity(hex.len() / 2);
    for i in (0..hex.len()).step_by(2) {
        udid_bytes.push(
            u8::from_str_radix(&hex[i..i + 2], 16)
                .map_err(|_| "3u: UDID не является hex".to_string())?,
        );
    }
    let mut out = Vec::new();
    out.extend_from_slice(&device_type.to_le_bytes());
    out.extend_from_slice(&key_type_support.to_le_bytes());
    out.extend_from_slice(&step2_value.to_le_bytes());
    push_field(&mut out, &udid_bytes);
    push_field(&mut out, cert);
    push_field(&mut out, ready_grappa);
    push_field(&mut out, rq);
    push_field(&mut out, rq_sig);
    Ok(out)
}

#[derive(Debug)]
struct Step3 {
    rs: Vec<u8>,
    rs_sig: Vec<u8>,
    #[allow(dead_code)]
    numbers: Vec<u8>,
}

fn parse_step3_response(resp: &[u8]) -> Result<Step3, String> {
    if resp.len() >= 6 && le_u32(resp, 0) == MAGIC && resp[4] == 0xC9 {
        let is_error_code_pack = resp.len() >= 12
            && le_u16(resp, 4) == STEP3_ERROR_CODE
            && 12usize.saturating_add(le_u32(resp, 8) as usize) <= resp.len();
        if !is_error_code_pack {
            return Err(format!("3u: сервер вернул код ошибки 0x{:02x}", resp[5]));
        }
    }
    let pack = parse_pack(resp)?;
    match pack.kind {
        STEP3_RESPONSE => {
            let p = &pack.payload;
            let mut off = 0usize;
            let mut read_field = |label: &str| -> Result<Vec<u8>, String> {
                if off + 4 > p.len() {
                    return Err(format!("3u: ответ шага 3 обрезан ({label})"));
                }
                let len = le_u32(p, off) as usize;
                off += 4;
                if off + len > p.len() {
                    return Err(format!("3u: ответ шага 3 обрезан ({label})"));
                }
                let v = p[off..off + len].to_vec();
                off += len;
                Ok(v)
            };
            let rs = read_field("afsync.rs")?;
            let rs_sig = read_field("afsync.rs.sig")?;
            let numbers = read_field("numbers")?;
            Ok(Step3 {
                rs,
                rs_sig,
                numbers,
            })
        }
        STEP3_ERROR => {
            let p = &pack.payload;
            let msg = if p.len() >= 4 {
                let declared = le_u32(p, 0) as usize;
                let count = declared.min(p.len().saturating_sub(4));
                String::from_utf8_lossy(&p[4..4 + count]).into_owned()
            } else {
                String::from_utf8_lossy(p).into_owned()
            };
            let msg = msg.trim();
            Err(format!(
                "3u: сервер отклонил авторизацию{}",
                if msg.is_empty() { String::new() } else { format!(": {msg}") }
            ))
        }
        STEP3_ERROR_CODE => {
            let code = pack.payload.get(1).copied().unwrap_or(0);
            Err(format!("3u: сервер вернул код ошибки 0x{code:02x}"))
        }
        other => Err(format!("3u: неожиданный тип ответа шага 3 (0x{other:04x})")),
    }
}

// ── HTTP клиент 3u ──────────────────────────────────────────────────────────

struct ThreeUClient {
    http: reqwest::Client,
    cookies: Vec<(String, String)>,
}

impl ThreeUClient {
    fn new() -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| format!("3u: HTTP-клиент: {e}"))?;
        Ok(Self {
            http,
            cookies: Vec::new(),
        })
    }

    async fn post(&mut self, body: Vec<u8>, label: &str) -> Result<Vec<u8>, String> {
        let cookie_header = self
            .cookies
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ");
        let mut request = self
            .http
            .post(ENDPOINT)
            .header("User-Agent", USER_AGENT)
            .header("Accept", "*/*")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body);
        if !cookie_header.is_empty() {
            request = request.header("Cookie", cookie_header);
        }
        let response = request
            .send()
            .await
            .map_err(|e| format!("3u: нет связи с сервером авторизации ({label}). Проверьте интернет: {e}"))?;
        let status = response.status();
        let set_cookies: Vec<String> = response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .map(str::to_string)
            .collect();
        self.store_cookies(&set_cookies);
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("3u: ответ сервера не получен ({label}): {e}"))?
            .to_vec();
        if !status.is_success() {
            return Err(format!("3u: сервер авторизации ответил HTTP {} ({label})", status.as_u16()));
        }
        Ok(bytes)
    }

    fn store_cookies(&mut self, headers: &[String]) {
        for header in headers {
            for part in header.split(',') {
                let pair = part.split(';').next().unwrap_or("").trim();
                let Some(eq) = pair.find('=') else { continue };
                if eq == 0 {
                    continue;
                }
                let name = pair[..eq].trim();
                let value = pair[eq + 1..].trim();
                if name.is_empty() || name.chars().any(char::is_whitespace) {
                    continue;
                }
                self.cookies.retain(|(k, _)| k != name);
                self.cookies.push((name.to_string(), value.to_string()));
            }
        }
    }

    async fn step2(&mut self, udid: &str) -> Result<Step2, String> {
        let hex = normalized_udid_hex(udid).ok_or("3u: некорректный UDID устройства")?;
        let region = step2_region(&hex);
        let body = make_pack(&region, STEP2_REQUEST);
        let resp = self.post(body, "шаг 2").await?;
        parse_step2_response(&resp)
    }

    #[allow(clippy::too_many_arguments)]
    async fn step3(
        &mut self,
        device_type: u32,
        key_type_support: u32,
        step2_value: u32,
        udid: &str,
        certificate: &[u8],
        ready_grappa: &[u8],
        rq: &[u8],
        rq_sig: &[u8],
    ) -> Result<Step3, String> {
        let region = build_step3_region(
            device_type,
            key_type_support,
            step2_value,
            udid,
            certificate,
            ready_grappa,
            rq,
            rq_sig,
        )?;
        let body = make_pack(&region, STEP3_REQUEST);
        let resp = self.post(body, "шаг 3").await?;
        parse_step3_response(&resp)
    }
}

// ── ATC (little-endian plist framing) ───────────────────────────────────────

fn pdict(entries: Vec<(&str, plist::Value)>) -> plist::Value {
    let mut d = plist::Dictionary::new();
    for (k, v) in entries {
        d.insert(k.to_string(), v);
    }
    plist::Value::Dictionary(d)
}

fn pstr(s: &str) -> plist::Value {
    plist::Value::String(s.to_string())
}

fn pint(v: u64) -> plist::Value {
    plist::Value::from(v)
}

async fn atc_send(sock: &mut idevice::IdeviceSocket, msg: &plist::Value) -> Result<(), String> {
    let mut body = Vec::new();
    msg.to_writer_binary(&mut body)
        .map_err(|e| format!("3u: не удалось собрать сообщение ATC: {e}"))?;
    if body.is_empty() || body.len() > MAX_ATC_FRAME {
        return Err("3u: недопустимый размер сообщения ATC".into());
    }
    let mut frame = Vec::with_capacity(4 + body.len());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    sock.write_all(&frame)
        .await
        .map_err(|e| format!("3u: связь с iPhone прервалась (ATC): {e}"))?;
    sock.flush()
        .await
        .map_err(|e| format!("3u: связь с iPhone прервалась (ATC): {e}"))?;
    Ok(())
}

async fn atc_recv(sock: &mut idevice::IdeviceSocket, timeout: Duration) -> Option<plist::Value> {
    let mut hdr = [0u8; 4];
    match tokio::time::timeout(timeout, sock.read_exact(&mut hdr)).await {
        Ok(Ok(_)) => {}
        _ => return None,
    }
    let len = u32::from_le_bytes(hdr) as usize;
    if len == 0 || len > MAX_ATC_FRAME {
        return None;
    }
    let mut body = vec![0u8; len];
    match tokio::time::timeout(Duration::from_secs(6), sock.read_exact(&mut body)).await {
        Ok(Ok(_)) => {}
        _ => return None,
    }
    plist::Value::from_reader(Cursor::new(body)).ok()
}

async fn atc_handshake(sock: &mut idevice::IdeviceSocket, grappa: &[u8]) -> Result<Vec<u8>, String> {
    for _ in 0..10 {
        match atc_recv(sock, Duration::from_secs(2)).await {
            Some(v) => {
                let cmd = v
                    .as_dictionary()
                    .and_then(|d| d.get("Command"))
                    .and_then(plist::Value::as_string)
                    .unwrap_or("");
                if cmd == "SyncAllowed" {
                    break;
                }
            }
            None => break,
        }
    }
    let host_info = pdict(vec![
        ("SyncHostName", pstr("pc")),
        ("SyncedDataclasses", plist::Value::Array(Vec::new())),
        ("Version", pstr("12.6.0.100")),
        ("Grappa", plist::Value::Data(grappa.to_vec())),
        ("LibraryID", pstr("5AC547BA5322B210")),
    ]);
    let params = pdict(vec![
        ("HostInfo", host_info),
        ("Dataclasses", plist::Value::Array(vec![pstr("Keybag")])),
        ("DataclassAnchors", plist::Value::Dictionary(plist::Dictionary::new())),
    ]);
    let msg = pdict(vec![
        ("Command", pstr("RequestingSync")),
        ("Session", pint(1)),
        ("Params", params),
    ]);
    atc_send(sock, &msg).await?;
    for _ in 0..12 {
        let Some(reply) = atc_recv(sock, Duration::from_secs(5)).await else {
            return Err("3u: iPhone не ответил на запрос синхронизации.".into());
        };
        let Some(dict) = reply.as_dictionary() else {
            continue;
        };
        let cmd = dict
            .get("Command")
            .and_then(plist::Value::as_string)
            .unwrap_or("");
        match cmd {
            "ReadyForSync" => {
                let grappa = dict
                    .get("Params")
                    .and_then(plist::Value::as_dictionary)
                    .and_then(|p| p.get("DeviceInfo"))
                    .and_then(plist::Value::as_dictionary)
                    .and_then(|d| d.get("Grappa"))
                    .and_then(plist::Value::as_data)
                    .filter(|d| !d.is_empty())
                    .ok_or("3u: iPhone не передал Grappa для синхронизации.")?;
                return Ok(grappa.to_vec());
            }
            "SyncFailed" | "SyncFinished" => {
                return Err(format!("3u: iPhone отклонил синхронизацию ({cmd})."));
            }
            _ => {}
        }
    }
    Err("3u: iPhone не подтвердил готовность к синхронизации.".into())
}

async fn atc_finish(sock: &mut idevice::IdeviceSocket) -> Result<(), String> {
    let sync_types = pdict(vec![
        ("VoiceMemo", pint(1)),
        ("Ringtone", pint(1)),
        ("Media", pint(1)),
    ]);
    let anchors = pdict(vec![
        ("Data", pstr("0")),
        ("Book", pstr("0")),
        ("Media", pstr("0")),
    ]);
    let params = pdict(vec![("SyncTypes", sync_types), ("DataclassAnchors", anchors)]);
    let msg = pdict(vec![
        ("Command", pstr("FinishedSyncingMetadata")),
        ("Session", pint(1)),
        ("Params", params),
    ]);
    atc_send(sock, &msg).await?;
    for _ in 0..5 {
        if atc_recv(sock, Duration::from_secs(3)).await.is_none() {
            break;
        }
    }
    Ok(())
}

// ── AFC ─────────────────────────────────────────────────────────────────────

async fn afc_read(afc: &mut AfcClient, path: &str) -> Result<Vec<u8>, String> {
    let mut file = afc
        .open(path, AfcFopenMode::RdOnly)
        .await
        .map_err(|e| format!("3u: не удалось открыть {path} на iPhone: {e}"))?;
    let data = file
        .read_entire()
        .await
        .map_err(|e| format!("3u: не удалось прочитать {path}: {e}"))?;
    file.close()
        .await
        .map_err(|e| format!("3u: не удалось закрыть {path}: {e}"))?;
    Ok(data)
}

async fn afc_write(afc: &mut AfcClient, path: &str, data: &[u8]) -> Result<(), String> {
    let _ = afc.remove(path).await;
    let mut file = afc
        .open(path, AfcFopenMode::WrOnly)
        .await
        .map_err(|e| format!("3u: не удалось открыть {path} на запись: {e}"))?;
    file.write_entire(data)
        .await
        .map_err(|e| format!("3u: не удалось записать {path}: {e}"))?;
    file.close()
        .await
        .map_err(|e| format!("3u: не удалось закрыть {path}: {e}"))?;
    Ok(())
}

// ── Авторизация устройства ──────────────────────────────────────────────────

/// Полный цикл 3uFPSync: шаг 2 → ATC RequestingSync/ReadyForSync → AFC afsync.rq →
/// шаг 3 → запись afsync.rs → FinishedSyncingMetadata.
pub async fn authorize(udid: &str, network: bool) -> Result<(), String> {
    let addr = UsbmuxdAddr::from_env_var().unwrap_or_default();
    let mut conn = tokio::time::timeout(Duration::from_secs(6), addr.connect(0))
        .await
        .map_err(|_| "3u: usbmuxd не отвечает.".to_string())?
        .map_err(|e| format!("3u: usbmuxd недоступен: {e}"))?;
    let devices = conn
        .get_devices()
        .await
        .map_err(|e| format!("3u: usbmuxd: {e}"))?;
    let want_network = |d: &&idevice::usbmuxd::UsbmuxdDevice| matches!(d.connection_type, Connection::Network(_));
    let device = devices
        .iter()
        .find(|d| d.udid.eq_ignore_ascii_case(udid) && (want_network(d) == network))
        .or_else(|| devices.iter().find(|d| d.udid.eq_ignore_ascii_case(udid)))
        .cloned()
        .ok_or("3u: iPhone не найден. Подключите устройство и повторите.")?;
    let provider = device.to_provider(addr, "signum");
    let pairing = provider
        .get_pairing_file()
        .await
        .map_err(|_| "3u: нет записи сопряжения с iPhone. Подключите кабель и подтвердите доверие.".to_string())?;

    let mut lockdown = LockdownClient::connect(&provider)
        .await
        .map_err(|e| format!("3u: не удалось подключиться к iPhone: {e}"))?;
    let legacy = lockdown
        .start_session(&pairing)
        .await
        .map_err(|e| format!("3u: iPhone не принял сессию: {e}"))?;

    let domain = "com.apple.mobile.iTunes";
    let device_type = lockdown
        .get_value(Some("FairPlayDeviceType"), Some(domain))
        .await
        .ok()
        .and_then(|v| v.as_unsigned_integer())
        .unwrap_or(0) as u32;
    let key_type_support = lockdown
        .get_value(Some("KeyTypeSupportVersion"), Some(domain))
        .await
        .ok()
        .and_then(|v| v.as_unsigned_integer())
        .unwrap_or(0) as u32;
    let certificate = lockdown
        .get_value(Some("FairPlayCertificate"), Some(domain))
        .await
        .ok()
        .and_then(|v| v.as_data().map(|d| d.to_vec()))
        .filter(|d| !d.is_empty())
        .ok_or("3u: iPhone не сообщил FairPlayCertificate.")?;

    let mut client = ThreeUClient::new()?;
    let step2 = client.step2(udid).await?;

    let (port, ssl) = lockdown
        .start_service("com.apple.atc")
        .await
        .map_err(|e| format!("3u: iPhone не запустил синхронизацию (ATC): {e}"))?;
    let mut atc_device = provider
        .connect(port)
        .await
        .map_err(|e| format!("3u: не удалось подключиться к ATC: {e}"))?;
    if ssl {
        atc_device
            .start_session(&pairing, legacy)
            .await
            .map_err(|e| format!("3u: iPhone не принял защищённую сессию ATC: {e}"))?;
    }
    let mut sock = atc_device
        .get_socket()
        .ok_or("3u: нет соединения ATC с iPhone.")?;
    let ready_grappa = atc_handshake(&mut sock, &step2.grappa).await?;

    let mut afc = AfcClient::connect(&provider)
        .await
        .map_err(|e| format!("3u: AFC недоступен: {e}"))?;
    let rq = afc_read(&mut afc, "/AirFair/sync/afsync.rq").await?;
    let rq_sig = afc_read(&mut afc, "/AirFair/sync/afsync.rq.sig").await?;

    let step3 = client
        .step3(
            device_type,
            key_type_support,
            step2.value,
            udid,
            &certificate,
            &ready_grappa,
            &rq,
            &rq_sig,
        )
        .await?;
    afc_write(&mut afc, "/AirFair/sync/afsync.rs", &step3.rs).await?;
    afc_write(&mut afc, "/AirFair/sync/afsync.rs.sig", &step3.rs_sig).await?;
    let _ = &step3.numbers;
    atc_finish(&mut sock).await?;
    Ok(())
}

// ── SINF (FairPlay) ─────────────────────────────────────────────────────────

fn md5(data: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
        14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15,
        21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());
    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;
    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            *w = le_u32(chunk, i * 4);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | (!b & d), i),
                16..=31 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let tmp = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(tmp.rotate_left(S[i]));
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

fn aes_cbc_encrypt(data: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    if key.len() != 16 {
        return Err("3u: AES-128 требует 16-байтовый ключ.".into());
    }
    if data.is_empty() {
        return Ok(Vec::new());
    }
    if data.len() % 16 != 0 {
        return Err("3u: длина данных для AES-128-CBC не кратна 16.".into());
    }
    let key_arr = GenericArray::clone_from_slice(key);
    let iv_arr = GenericArray::clone_from_slice(iv);
    let mut buf = data.to_vec();
    let enc = cbc::Encryptor::<Aes128>::new(&key_arr, &iv_arr);
    let out = enc
        .encrypt_padded_mut::<NoPadding>(&mut buf, data.len())
        .map_err(|_| "3u: ошибка шифрования SINF.".to_string())?;
    Ok(out.to_vec())
}

fn aes_cbc_decrypt(data: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    if key.len() != 16 {
        return Err("3u: AES-128 требует 16-байтовый ключ.".into());
    }
    if data.is_empty() {
        return Ok(Vec::new());
    }
    if data.len() % 16 != 0 {
        return Err("3u: длина шифртекста SINF не кратна 16.".into());
    }
    let key_arr = GenericArray::clone_from_slice(key);
    let iv_arr = GenericArray::clone_from_slice(iv);
    let mut buf = data.to_vec();
    let dec = cbc::Decryptor::<Aes128>::new(&key_arr, &iv_arr);
    let out = dec
        .decrypt_padded_mut::<NoPadding>(&mut buf)
        .map_err(|_| "3u: ошибка расшифровки SINF.".to_string())?;
    Ok(out.to_vec())
}

fn credential_bytes(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() != 32 {
        return Err("3u: ключ должен быть 32-значной hex-строкой.".into());
    }
    let bytes = hex.as_bytes();
    let mut out = Vec::with_capacity(16);
    for i in (0..32).step_by(2) {
        let hi = (bytes[i] as char)
            .to_digit(16)
            .ok_or("3u: ключ содержит недопустимые символы.")?;
        let lo = (bytes[i + 1] as char)
            .to_digit(16)
            .ok_or("3u: ключ содержит недопустимые символы.")?;
        out.push(((hi << 4) | lo) as u8);
    }
    Ok(out)
}

fn xor_key(credential: &[u8]) -> Vec<u8> {
    credential.iter().map(|b| b ^ 0x30).collect()
}

#[derive(Clone)]
struct Atom {
    kind: [u8; 4],
    payload: Vec<u8>,
}

#[derive(Clone)]
struct InnerAtom {
    kind: [u8; 4],
    payload_offset: usize,
    payload_length: usize,
    declared_payload_length: usize,
}

struct Parsed {
    root_children: Vec<Atom>,
    schi_index: usize,
    schi_atoms: Vec<Atom>,
    user: usize,
    key: usize,
    iviv: usize,
    name: usize,
    priv_: usize,
}

struct Decrypted {
    clear: Vec<u8>,
    iviv: Vec<u8>,
    trailer: usize,
}

fn parse_atoms(bytes: &[u8]) -> Result<Vec<Atom>, String> {
    let mut atoms = Vec::new();
    let mut off = 0usize;
    while off < bytes.len() {
        if off + 8 > bytes.len() {
            return Err("3u: SINF повреждён (заголовок atom обрезан).".into());
        }
        let size = be_u32(bytes, off) as usize;
        let kind = [bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]];
        if size < 8 || off + size > bytes.len() {
            return Err("3u: SINF повреждён (неверный размер atom).".into());
        }
        atoms.push(Atom {
            kind,
            payload: bytes[off + 8..off + size].to_vec(),
        });
        off += size;
    }
    Ok(atoms)
}

fn serialize_atoms(atoms: &[Atom]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    for a in atoms {
        let size = a.payload.len() + 8;
        if size > u32::MAX as usize {
            return Err("3u: SINF atom слишком большой.".into());
        }
        out.extend_from_slice(&(size as u32).to_be_bytes());
        out.extend_from_slice(&a.kind);
        out.extend_from_slice(&a.payload);
    }
    Ok(out)
}

fn c_string(bytes: &[u8]) -> &[u8] {
    match bytes.iter().position(|&b| b == 0) {
        Some(i) => &bytes[..i],
        None => bytes,
    }
}

fn parse_inner(clear: &[u8]) -> Result<Vec<InnerAtom>, String> {
    if clear.len() < 4 || &clear[0..4] != b"itun" {
        return Err(NOT_C1F2.into());
    }
    let mut atoms = Vec::new();
    let mut off = 4usize;
    while off < clear.len() {
        if off + 8 > clear.len() {
            if clear[off..].iter().all(|&b| b == 0) {
                break;
            }
            return Err("3u: SINF повреждён (внутренний atom обрезан).".into());
        }
        let size = be_u32(clear, off) as usize;
        let kind = [clear[off + 4], clear[off + 5], clear[off + 6], clear[off + 7]];
        if size < 8 {
            return Err("3u: SINF повреждён (неверный размер внутреннего atom).".into());
        }
        let payload_offset = off + 8;
        let declared = size - 8;
        if payload_offset + declared <= clear.len() {
            atoms.push(InnerAtom {
                kind,
                payload_offset,
                payload_length: declared,
                declared_payload_length: declared,
            });
            off = payload_offset + declared;
        } else if payload_offset <= clear.len() && &kind == b"name" {
            // Хвост из 8 нулей у name может быть обрезан в priv.
            atoms.push(InnerAtom {
                kind,
                payload_offset,
                payload_length: clear.len() - payload_offset,
                declared_payload_length: declared,
            });
            off = clear.len();
        } else {
            return Err("3u: SINF повреждён (внутренний atom выходит за границы).".into());
        }
    }
    Ok(atoms)
}

fn validate_inner(atoms: &[InnerAtom]) -> Result<(), String> {
    if !atoms.iter().any(|a| &a.kind == b"key " && a.payload_length == 16) {
        return Err("3u: SINF повреждён (нет рабочего ключа в priv).".into());
    }
    if !atoms.iter().any(|a| &a.kind == b"iviv" && a.payload_length == 16) {
        return Err("3u: SINF повреждён (нет iviv в priv).".into());
    }
    if !atoms.iter().any(|a| &a.kind == b"name" && a.payload_length > 0) {
        return Err("3u: SINF повреждён (нет name в priv).".into());
    }
    Ok(())
}

fn split_priv(payload: &[u8]) -> Result<(Vec<u8>, usize), String> {
    if !payload.is_empty() && payload.len() % 16 == 0 {
        return Ok((payload.to_vec(), 0));
    }
    if payload.len() > 8 && (payload.len() - 8) % 16 == 0 {
        if !payload[payload.len() - 8..].iter().all(|&b| b == 0) {
            return Err("3u: SINF повреждён (хвост priv не нулевой).".into());
        }
        return Ok((payload[..payload.len() - 8].to_vec(), 8));
    }
    Err("3u: SINF повреждён (недопустимая длина priv).".into())
}

fn make_name_payload(old_len: usize) -> Vec<u8> {
    let name = TARGET_BUYER.as_bytes();
    if old_len <= name.len() {
        name.to_vec()
    } else {
        let mut out = name.to_vec();
        out.resize(old_len, 0);
        out
    }
}

fn parse_structure(bytes: &[u8]) -> Result<Parsed, String> {
    let roots = parse_atoms(bytes)?;
    if roots.len() != 1 || &roots[0].kind != b"sinf" {
        return Err("3u: SINF повреждён (нет корневого atom sinf).".into());
    }
    let root_children = parse_atoms(&roots[0].payload)?;
    let schi_indices: Vec<usize> = root_children
        .iter()
        .enumerate()
        .filter(|(_, a)| &a.kind == b"schi")
        .map(|(i, _)| i)
        .collect();
    if schi_indices.len() != 1 {
        return Err("3u: SINF повреждён (ожидался один schi).".into());
    }
    let schi_index = schi_indices[0];
    let schi_atoms = parse_atoms(&root_children[schi_index].payload)?;
    let unique = |t: &[u8; 4]| -> Result<usize, String> {
        let m: Vec<usize> = schi_atoms
            .iter()
            .enumerate()
            .filter(|(_, a)| &a.kind == t)
            .map(|(i, _)| i)
            .collect();
        if m.len() != 1 {
            return Err(format!(
                "3u: SINF повреждён (ожидался один atom {}).",
                String::from_utf8_lossy(t)
            ));
        }
        Ok(m[0])
    };
    let user = unique(b"user")?;
    let key = unique(b"key ")?;
    let iviv = unique(b"iviv")?;
    let name = unique(b"name")?;
    let priv_ = unique(b"priv")?;
    Ok(Parsed {
        root_children,
        schi_index,
        schi_atoms,
        user,
        key,
        iviv,
        name,
        priv_,
    })
}

fn decrypt(parsed: &Parsed, credential_hex: &str) -> Result<Decrypted, String> {
    let user = &parsed.schi_atoms[parsed.user].payload;
    let key = &parsed.schi_atoms[parsed.key].payload;
    let iviv = &parsed.schi_atoms[parsed.iviv].payload;
    let name_payload = &parsed.schi_atoms[parsed.name].payload;
    let priv_payload = &parsed.schi_atoms[parsed.priv_].payload;
    if iviv.len() != 16 {
        return Err("3u: SINF повреждён (iviv не 16 байт).".into());
    }
    if user.len() != 4 || key.len() != 4 {
        return Err("3u: SINF повреждён (selectors не 4 байта).".into());
    }
    let credential = credential_bytes(credential_hex).map_err(|_| NOT_C1F2.to_string())?;
    let cred_key = xor_key(&credential);
    let name_c = c_string(name_payload);
    let mut iv_input = Vec::with_capacity(name_c.len() + iviv.len());
    iv_input.extend_from_slice(name_c);
    iv_input.extend_from_slice(iviv);
    let iv = md5(&iv_input);
    let (cipher, trailer) = split_priv(priv_payload)?;
    let clear = aes_cbc_decrypt(&cipher, &cred_key, &iv)?;
    let inner_atoms = parse_inner(&clear)?;
    validate_inner(&inner_atoms)?;
    Ok(Decrypted {
        clear,
        iviv: iviv.clone(),
        trailer,
    })
}

/// Пересобирает SINF: `priv` разворачивается исходным ключом (c1f2 или source),
/// переоборачивается под c1f2, selectors → e3cfae50/00000002, buyer → Anonymous.
/// Возвращает (новые байты, изменён ли файл).
fn process_sinf(
    original: &[u8],
    credential_hex: &str,
    source_credential: Option<&str>,
) -> Result<(Vec<u8>, bool), String> {
    let parsed = parse_structure(original)?;
    let usable_source = source_credential
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|s| !s.eq_ignore_ascii_case(credential_hex))
        .filter(|s| credential_bytes(s).is_ok());

    let mut used_target = false;
    let dec = match decrypt(&parsed, credential_hex) {
        Ok(d) => {
            used_target = true;
            d
        }
        Err(e) if e == NOT_C1F2 => match usable_source {
            Some(src) => decrypt(&parsed, src).map_err(|_| {
                "3u: SINF не удалось расшифровать ни ключом 3u, ни указанным ключом Apple ID.".to_string()
            })?,
            None => {
                return Err(
                    "3u: SINF зашифрован не ключом 3u. Если это IPA из вашего Apple ID, укажите его FairPlay-ключ (32 hex) в настройках."
                        .into(),
                )
            }
        },
        Err(e) => return Err(e),
    };

    let target_name = TARGET_BUYER.as_bytes();
    let outer_name_payload = &parsed.schi_atoms[parsed.name].payload;
    let outer_name = c_string(outer_name_payload);
    let outer_user = &parsed.schi_atoms[parsed.user].payload;
    let outer_key = &parsed.schi_atoms[parsed.key].payload;
    let outer_is_target = outer_user.as_slice() == TARGET_USER.as_slice()
        && outer_key.as_slice() == TARGET_KEY.as_slice()
        && outer_name == target_name;

    let clear = &dec.clear;
    let inner_atoms = parse_inner(clear)?;
    let mut inner_is_target = true;
    for a in &inner_atoms {
        let payload = &clear[a.payload_offset..a.payload_offset + a.payload_length];
        if &a.kind == b"name" {
            if c_string(payload) != target_name {
                inner_is_target = false;
            }
        } else if (&a.kind == b"user" || &a.kind == b"key ") && a.payload_length == 4 {
            let wanted: &[u8] = if &a.kind == b"user" { &TARGET_USER } else { &TARGET_KEY };
            if payload != wanted {
                inner_is_target = false;
            }
        }
    }
    if used_target && outer_is_target && inner_is_target {
        return Ok((original.to_vec(), false));
    }

    let credential = credential_bytes(credential_hex)?;
    let cred_key = xor_key(&credential);
    let iviv = &parsed.schi_atoms[parsed.iviv].payload;
    if iviv.len() != 16 {
        return Err("3u: SINF повреждён (iviv не 16 байт).".into());
    }

    let mut new_clear: Vec<u8> = b"itun".to_vec();
    for a in &inner_atoms {
        let old_payload = &clear[a.payload_offset..a.payload_offset + a.payload_length];
        let new_payload: Vec<u8> = if &a.kind == b"name" {
            make_name_payload(old_payload.len())
        } else if (&a.kind == b"user" || &a.kind == b"key ") && old_payload.len() == 4 {
            if &a.kind == b"user" {
                TARGET_USER.to_vec()
            } else {
                TARGET_KEY.to_vec()
            }
        } else {
            old_payload.to_vec()
        };
        let delta = new_payload.len() as isize - a.payload_length as isize;
        let declared = (a.declared_payload_length as isize + delta).max(new_payload.len() as isize) as usize;
        let size = declared + 8;
        new_clear.extend_from_slice(&(size as u32).to_be_bytes());
        new_clear.extend_from_slice(&a.kind);
        new_clear.extend_from_slice(&new_payload);
    }
    while new_clear.len() % 16 != 0 {
        new_clear.push(0);
    }

    let mut iv_input = Vec::with_capacity(target_name.len() + iviv.len());
    iv_input.extend_from_slice(target_name);
    iv_input.extend_from_slice(iviv);
    let new_iv = md5(&iv_input);
    let mut new_priv = aes_cbc_encrypt(&new_clear, &cred_key, &new_iv)?;
    if dec.trailer == 8 {
        new_priv.extend_from_slice(&[0u8; 8]);
    }

    let mut new_schi = parsed.schi_atoms.clone();
    new_schi[parsed.user].payload = TARGET_USER.to_vec();
    new_schi[parsed.key].payload = TARGET_KEY.to_vec();
    new_schi[parsed.name].payload = make_name_payload(outer_name_payload.len());
    new_schi[parsed.priv_].payload = new_priv;
    let mut new_root = parsed.root_children.clone();
    new_root[parsed.schi_index].payload = serialize_atoms(&new_schi)?;
    let final_bytes = serialize_atoms(&[Atom {
        kind: *b"sinf",
        payload: serialize_atoms(&new_root)?,
    }])?;

    let check = parse_structure(&final_bytes)?;
    let check_dec = decrypt(&check, credential_hex)?;
    if check_dec.clear != new_clear {
        return Err("3u: самопроверка пересобранного SINF не прошла.".into());
    }
    if check.schi_atoms[check.user].payload.as_slice() != TARGET_USER.as_slice()
        || check.schi_atoms[check.key].payload.as_slice() != TARGET_KEY.as_slice()
        || c_string(&check.schi_atoms[check.name].payload) != target_name
    {
        return Err("3u: самопроверка selectors SINF не прошла.".into());
    }
    Ok((final_bytes, true))
}

// ── Пересборка IPA ──────────────────────────────────────────────────────────

pub struct PersonalizeResult {
    pub modified: usize,
    pub skipped: usize,
    pub total: usize,
}

fn write_personalized_ipa(
    archive: &mut zip::ZipArchive<BufReader<std::fs::File>>,
    replacements: &HashMap<usize, Vec<u8>>,
    output: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if let Some(parent) = output.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let out_file = std::fs::File::create(output).map_err(|e| format!("Не удалось создать файл: {e}"))?;
    let mut writer = zip::ZipWriter::new(std::io::BufWriter::new(out_file));
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));
    for i in 0..archive.len() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Установка отменена".into());
        }
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.into_owned();
        if entry.is_dir() {
            continue;
        }
        let mode = entry.unix_mode().unwrap_or(0o644);
        let options = opts.unix_permissions(if mode & 0o111 != 0 { 0o755 } else { 0o644 });
        writer.start_file(name, options).map_err(|e| e.to_string())?;
        if let Some(new_data) = replacements.get(&i) {
            writer.write_all(new_data).map_err(|e| e.to_string())?;
        } else {
            let mut buf = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
            writer.write_all(&buf).map_err(|e| e.to_string())?;
        }
    }
    let mut inner = writer.finish().map_err(|e| e.to_string())?;
    inner.flush().map_err(|e| e.to_string())?;
    Ok(())
}

/// Готовит копию IPA с SINF, пересобранными под ключ 3u. Заменяет только SINF.
pub fn personalize_ipa(
    input: &Path,
    output: &Path,
    source_credential: &str,
    cancel: &AtomicBool,
) -> Result<PersonalizeResult, String> {
    let file = std::fs::File::open(input).map_err(|e| format!("Не удалось открыть IPA: {e}"))?;
    let mut archive = zip::ZipArchive::new(BufReader::new(file))
        .map_err(|e| format!("Некорректный ZIP IPA: {e}"))?;
    let mut sinf: Vec<(usize, String)> = Vec::new();
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.into_owned();
        if name.to_ascii_lowercase().ends_with(".sinf") && entry.is_file() {
            sinf.push((i, name));
        }
    }
    if sinf.is_empty() {
        return Err(
            "Новый метод (3uFPSync) работает только с зашифрованными IPA из App Store: в файле нет SINF (SC_Info). Выберите «Обычный» способ."
                .into(),
        );
    }
    let total = sinf.len();
    let mut replacements: HashMap<usize, Vec<u8>> = HashMap::new();
    let mut modified = 0usize;
    let mut skipped = 0usize;
    for (index, name) in &sinf {
        if cancel.load(Ordering::Relaxed) {
            return Err("Установка отменена".into());
        }
        let mut entry = archive.by_index(*index).map_err(|e| e.to_string())?;
        if entry.size() > 16 * 1024 * 1024 {
            return Err(format!("SINF слишком большой: {name}"));
        }
        let mut data = Vec::new();
        entry
            .read_to_end(&mut data)
            .map_err(|e| format!("Не удалось прочитать {name}: {e}"))?;
        let (out, changed) = process_sinf(&data, CREDENTIAL_HEX, Some(source_credential))?;
        if changed {
            replacements.insert(*index, out);
            modified += 1;
        } else {
            skipped += 1;
        }
    }
    if let Err(e) = write_personalized_ipa(&mut archive, &replacements, output, cancel) {
        let _ = std::fs::remove_file(output);
        return Err(e);
    }
    Ok(PersonalizeResult {
        modified,
        skipped,
        total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_string(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn crc16_matches_xmodem_check_value() {
        assert_eq!(crc16(b"123456789"), 0x31C3);
        assert_eq!(crc16(b""), 0);
    }

    #[test]
    fn md5_vectors() {
        assert_eq!(hex_string(&md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex_string(&md5(b"abc")), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            hex_string(&md5(b"The quick brown fox jumps over the lazy dog")),
            "9e107d9d372bb6826bd81d3542a419d6"
        );
    }

    #[test]
    fn step2_pack_roundtrip_and_response() {
        let region = step2_region("000080300000000000000001");
        assert_eq!(le_u32(&region, 0), 24);
        assert_eq!(&region[4..], b"000080300000000000000001");
        let pack = make_pack(&region, STEP2_REQUEST);
        let parsed = parse_pack(&pack).unwrap();
        assert_eq!(parsed.kind, STEP2_REQUEST);
        assert!(parsed.crc_matches);
        assert_eq!(parsed.payload, region);

        let mut payload = Vec::new();
        payload.extend_from_slice(&0x1234_5678u32.to_le_bytes());
        payload.extend_from_slice(&4u32.to_le_bytes());
        payload.extend_from_slice(&[1, 2, 3, 4]);
        let resp = make_pack(&payload, STEP2_RESPONSE);
        let step = parse_step2_response(&resp).unwrap();
        assert_eq!(step.value, 0x1234_5678);
        assert_eq!(step.grappa, vec![1, 2, 3, 4]);
    }

    #[test]
    fn step3_response_parses_three_fields() {
        let mut payload = Vec::new();
        push_field(&mut payload, b"rsdata");
        push_field(&mut payload, b"sig");
        push_field(&mut payload, b"1,2,3");
        let resp = make_pack(&payload, STEP3_RESPONSE);
        let step = parse_step3_response(&resp).unwrap();
        assert_eq!(step.rs.as_slice(), b"rsdata");
        assert_eq!(step.rs_sig.as_slice(), b"sig");
        assert_eq!(step.numbers.as_slice(), b"1,2,3");

        let mut err = Vec::new();
        let msg = b"denied";
        err.extend_from_slice(&(msg.len() as u32).to_le_bytes());
        err.extend_from_slice(msg);
        let resp = make_pack(&err, STEP3_ERROR);
        let e = parse_step3_response(&resp).unwrap_err();
        assert!(e.contains("denied"), "{e}");
    }

    #[test]
    fn build_step3_region_layout() {
        let region = build_step3_region(
            3,
            4,
            0xAABBCCDD,
            "00008030-0000000000000001",
            b"cert",
            b"grappa",
            b"rq",
            b"rqs",
        )
        .unwrap();
        assert_eq!(le_u32(&region, 0), 3);
        assert_eq!(le_u32(&region, 4), 4);
        assert_eq!(le_u32(&region, 8), 0xAABBCCDD);
        assert_eq!(le_u32(&region, 12), 12);
        assert_eq!(&region[16..28], &[0x00, 0x00, 0x80, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01]);
        let rest = &region[28..];
        assert_eq!(le_u32(rest, 0), 4);
        assert_eq!(&rest[4..8], b"cert");
        assert_eq!(le_u32(rest, 8), 6);
        assert_eq!(&rest[12..18], b"grappa");
    }

    fn atom(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + payload.len());
        out.extend_from_slice(&((8 + payload.len()) as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(payload);
        out
    }

    fn test_sinf(credential_hex: &str) -> Vec<u8> {
        let cred_key = xor_key(&credential_bytes(credential_hex).unwrap());
        let iviv = [7u8; 16];
        let work_key = [0x11u8; 16];
        let mut clear = b"itun".to_vec();
        clear.extend_from_slice(&atom(b"user", &[0, 0, 0, 0x0a]));
        clear.extend_from_slice(&atom(b"key ", &[0, 0, 0, 0x0a]));
        clear.extend_from_slice(&atom(b"key ", &work_key));
        clear.extend_from_slice(&atom(b"iviv", &iviv));
        clear.extend_from_slice(&atom(b"name", b"OldBuyer"));
        clear.extend_from_slice(&atom(b"righ", &[1, 2, 3]));
        while clear.len() % 16 != 0 {
            clear.push(0);
        }
        let name = b"OldBuyer";
        let mut iv_input = name.to_vec();
        iv_input.extend_from_slice(&iviv);
        let iv = md5(&iv_input);
        let cipher = aes_cbc_encrypt(&clear, &cred_key, &iv).unwrap();
        let mut schi = Vec::new();
        schi.extend_from_slice(&atom(b"user", &[0, 0, 0, 0x0a]));
        schi.extend_from_slice(&atom(b"key ", &[0, 0, 0, 0x0a]));
        schi.extend_from_slice(&atom(b"iviv", &iviv));
        schi.extend_from_slice(&atom(b"name", b"OldBuyer"));
        schi.extend_from_slice(&atom(b"priv", &cipher));
        let root_children = atom(b"schi", &schi);
        atom(b"sinf", &root_children)
    }

    #[test]
    fn repersonalizes_sinf_and_keeps_work_key() {
        let original = test_sinf(CREDENTIAL_HEX);
        let (updated, modified) = process_sinf(&original, CREDENTIAL_HEX, None).unwrap();
        assert!(modified);
        let parsed = parse_structure(&updated).unwrap();
        assert_eq!(parsed.schi_atoms[parsed.user].payload, TARGET_USER.to_vec());
        assert_eq!(parsed.schi_atoms[parsed.key].payload, TARGET_KEY.to_vec());
        assert_eq!(c_string(&parsed.schi_atoms[parsed.name].payload), b"Anonymous");
        let dec = decrypt(&parsed, CREDENTIAL_HEX).unwrap();
        let inner = parse_inner(&dec.clear).unwrap();
        let key = inner
            .iter()
            .find(|a| &a.kind == b"key " && a.payload_length == 16)
            .unwrap();
        assert_eq!(
            &dec.clear[key.payload_offset..key.payload_offset + 16],
            &[0x11u8; 16]
        );
        let (again, changed) = process_sinf(&updated, CREDENTIAL_HEX, None).unwrap();
        assert!(!changed);
        assert_eq!(again, updated);
    }

    #[test]
    fn foreign_credential_needs_source_key() {
        let other = "00112233445566778899aabbccddeeff";
        let original = test_sinf(other);
        let e = process_sinf(&original, CREDENTIAL_HEX, None).unwrap_err();
        assert!(e.contains("не ключом 3u"), "{e}");
        let (updated, modified) = process_sinf(&original, CREDENTIAL_HEX, Some(other)).unwrap();
        assert!(modified);
        let parsed = parse_structure(&updated).unwrap();
        let dec = decrypt(&parsed, CREDENTIAL_HEX).unwrap();
        let inner = parse_inner(&dec.clear).unwrap();
        assert!(inner.iter().any(|a| &a.kind == b"key " && a.payload_length == 16));
    }

    #[test]
    fn keybag_mismatch_detection() {
        assert!(is_keybag_mismatch("does not have a matching key in the FairPlay keybag"));
        assert!(is_keybag_mismatch("e8008018"));
        assert!(!is_keybag_mismatch("APIInternalError: ENOSPC"));
    }
}
