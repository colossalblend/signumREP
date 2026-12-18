use crate::itunes_lookup_client;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Semaphore};
use tokio::task::JoinSet;

const BATCH: usize = 4;
pub(crate) fn flag_code(code: &str) -> Option<&'static str> {
    MARKETS.split_whitespace().filter_map(|pair| pair.split_once(':'))
        .find(|(iso3, iso2)| iso3.eq_ignore_ascii_case(code) || iso2.eq_ignore_ascii_case(code))
        .map(|(_, iso2)| iso2)
}
const TTL: Duration = Duration::from_secs(30 * 60);
static SLOTS: Semaphore = Semaphore::const_new(2);
type Cache = HashMap<(u64, &'static str), (Instant, bool)>;
static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();

// Lookup is read-only and covers all ipatool 1.3.8 storefronts. The smaller
// list of supported account migrations must not restrict the availability UI.
const MARKETS: &str = "
USA:us FRA:fr DEU:de GBR:gb AUT:at BEL:be FIN:fi GRC:gr IRL:ie ITA:it
LUX:lu NLD:nl PRT:pt ESP:es CAN:ca SWE:se NOR:no DNK:dk CHE:ch AUS:au
NZL:nz JPN:jp HKG:hk SGP:sg CHN:cn KOR:kr IND:in MEX:mx RUS:ru TWN:tw
VNM:vn ZAF:za MYS:my PHL:ph THA:th IDN:id PAK:pk POL:pl SAU:sa TUR:tr
ARE:ae HUN:hu CHL:cl NPL:np PAN:pa LKA:lk ROU:ro MDV:mv CZE:cz BGD:bd
ISR:il UKR:ua KWT:kw HRV:hr CRI:cr SVK:sk LBN:lb QAT:qa SVN:si SRB:rs
COL:co VEN:ve BRA:br GTM:gt ARG:ar SLV:sv PER:pe DOM:do ECU:ec HND:hn
JAM:jm NIC:ni PRY:py URY:uy MAC:mo EGY:eg KAZ:kz EST:ee LVA:lv LTU:lt
MLT:mt LIE:li MDA:md ARM:am BWA:bw BGR:bg CIV:ci JOR:jo KEN:ke MKD:mk
MDG:mg MLI:ml MUS:mu NER:ne SEN:sn TUN:tn UGA:ug AIA:ai BHS:bs ATG:ag
BRB:bb BMU:bm VGB:vg CYM:ky DMA:dm GRD:gd MSR:ms KNA:kn LCA:lc VCT:vc
TTO:tt TCA:tc GUY:gy SUR:sr BLZ:bz BOL:bo CYP:cy ISL:is BHR:bh BRN:bn
NGA:ng OMN:om DZA:dz AGO:ao BLR:by UZB:uz LBY:ly AZE:az MMR:mm YEM:ye
TZA:tz GHA:gh CMR:cm ALB:al BEN:bj BTN:bt BFA:bf KHM:kh CPV:cv TCD:td
COG:cg FJI:fj GMB:gm GNB:gw KGZ:kg LAO:la LBR:lr MWI:mw MRT:mr FSM:fm
MNG:mn MOZ:mz NAM:na PLW:pw PNG:pg STP:st SYC:sc SLE:sl SLB:sb SWZ:sz
TJK:tj TKM:tm ZWE:zw NRU:nr TON:to VUT:vu AFG:af BIH:ba COD:cd GAB:ga
GEO:ge IRQ:iq MNE:me MAR:ma RWA:rw ZMB:zm XKX:xk";

#[derive(Serialize)]
pub struct Region {
    code: &'static str,
    iso2: &'static str,
    available: Option<bool>,
    failed: bool,
}

// Only an explicit empty lookup is evidence of absence.
fn availability(id: u64, body: &Value) -> Option<bool> {
    if body.get("errorMessage").is_some() || body.get("errorCode").is_some() { return None; }
    let rows = body.get("results")?.as_array()?;
    if body.get("resultCount")?.as_u64()? != rows.len() as u64 {
        return None;
    }
    if rows.is_empty() {
        return Some(false);
    }
    rows.iter()
        .any(|row| row["trackId"].as_u64() == Some(id) && row["wrapperType"] == "software")
        .then_some(true)
}

async fn probe(id: u64, iso2: &'static str) -> Option<bool> {
    let _slot = SLOTS.acquire().await.ok()?;
    let cache = CACHE.get_or_init(Mutex::default);
    if let Some(&(time, result)) = cache.lock().await.get(&(id, iso2)) {
        if time.elapsed() < TTL {
            return Some(result);
        }
    }
    let response = itunes_lookup_client()
        .ok()?
        .get(format!("https://itunes.apple.com/lookup?id={id}&country={iso2}&entity=software"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .ok()?;
    if response.status() != reqwest::StatusCode::OK {
        return None;
    }
    let result = availability(id, &response.json().await.ok()?)?;
    let mut entries = cache.lock().await;
    if entries.len() >= 2048 {
        entries.retain(|_, (time, _)| time.elapsed() < TTL);
        if let Some(&key) = entries.keys().next() {
            entries.remove(&key);
        }
    }
    entries.insert((id, iso2), (Instant::now(), result));
    Some(result)
}

#[tauri::command]
pub async fn app_regions(
    app_store_id: String, codes: Option<Vec<String>>,
    requests: tauri::State<'_, super::CatalogRequests>, request_id: String,
) -> Result<Vec<Region>, String> {
    requests.run(request_id, app_regions_inner(app_store_id, codes)).await
}

async fn app_regions_inner(app_store_id: String, codes: Option<Vec<String>>) -> Result<Vec<Region>, String> {
    let id = app_store_id
        .parse::<u64>()
        .ok()
        .filter(|&n| n > 0 && app_store_id.bytes().all(|b| b.is_ascii_digit()))
        .ok_or("Некорректный App Store ID")?;
    let mut regions: Vec<_> = MARKETS.split_whitespace()
        .filter_map(|pair| pair.split_once(':'))
        .map(|(code, iso2)| Region {
            code,
            iso2,
            available: None,
            failed: false,
        })
        .collect();
    regions.sort_by_key(|r| ["RUS", "USA", "KAZ", "TUR"].iter().position(|&c| c == r.code).unwrap_or(usize::MAX));
    if let Some(request) = &codes {
        if request.len() > BATCH || request.iter().any(|c| !regions.iter().any(|r| r.code == c.as_str())) {
            return Err("Некорректный список витрин".into());
        }
    }
    let mut tasks = JoinSet::new();
    {
        let cache = CACHE.get_or_init(Mutex::default).lock().await;
        for (i, region) in regions.iter_mut().enumerate() {
            let iso2 = region.iso2;
            if let Some(&(time, result)) = cache.get(&(id, iso2)) {
                if time.elapsed() < TTL {
                    region.available = Some(result);
                    continue;
                }
            }
            if codes.as_ref().map_or(i < BATCH, |list| list.iter().any(|c| c == region.code)) {
                tasks.spawn(async move { (i, probe(id, iso2).await) });
            }
        }
    }
    while let Some(task) = tasks.join_next().await {
        let (i, result) = task.map_err(|e| e.to_string())?;
        regions[i].available = result;
        regions[i].failed = result.is_none();
    }
    Ok(regions)
}

#[cfg(test)]
mod tests {
    use super::availability;
    use serde_json::json;

    #[test]
    fn markets_match_the_engine_table() {
        let source = include_str!("../../third_party/ipatool-cpp/upstream/appstore.cpp");
        let codes: std::collections::HashSet<_> = super::MARKETS.split_whitespace()
            .map(|pair| pair.split_once(':').unwrap().1.to_ascii_uppercase()).collect();
        assert_eq!(codes.len(), 177);
        for code in codes { assert!(source.contains(&format!("\"{code}\",\"143")), "{code}"); }
    }

    #[test]
    fn lookup_requires_matching_software_or_confirmed_empty_result() {
        let app = json!({"resultCount":1,"results":[{"trackId":123,"wrapperType":"software"}]});
        assert_eq!(availability(123, &app), Some(true));
        assert_eq!(availability(124, &app), None);
        assert_eq!(availability(123, &json!({"resultCount":0,"results":[]})), Some(false));
        assert_eq!(availability(123, &json!({"resultCount":1,"results":[]})), None);
        assert_eq!(availability(123, &json!({"error":"limited"})), None);
    }
}
