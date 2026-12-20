export type Badge = "store" | "restore" | "soon" | string;

export interface IcloudEnsureResult {
  status: "ready" | "not_needed" | "installed" | "failed" | "missing" | string;
  installed: boolean;
  message?: string | null;
}

export interface IcloudSetupProgress {
  phase: string;
  percent?: number;
  message?: string;
}

                                                                                  
export type ActivationMode = "deeplink" | "in_app_scan" | string;

export interface AppActivationItem {
  id: string;
  title: string;
  subtitle?: string;
                                                                  
  url?: string;
                                                                          
  qr_payload?: string;
  mode?: ActivationMode;
  hint?: string;
  app_store_id?: string;
  bundle_id?: string;
                                                         
  tb_id?: string;
}

export interface AppActivation {
  enabled?: boolean;
  title?: string;
  message?: string;
                                                                     
  provider?: "tb" | string;
  items: AppActivationItem[];
}

                                     
export interface TbActivationResponse {
  ok: boolean;
  id?: string;
  name?: string;
  scheme?: string;
  qr_payload?: string;
  mode?: ActivationMode;
  app_store_id?: string;
  bundle_id?: string;
  hint?: string;
                                                          
  expires_in?: number;
  ttl_seconds?: number;
  from_cache?: boolean;
  error?: string;
}

export interface CatalogGroup {
  id: string;
  title: string;
  priority?: number;
}

export interface CatalogBanner {
  id: string;
  title: string;
  text?: string;
  style?: string;
  app_id?: string | null;
  action_label?: string | null;
  priority?: number;
  active?: boolean;
}

export interface CatalogFeed {
  apps: CatalogApp[];
  groups: CatalogGroup[];
  banners: CatalogBanner[];
  from_cache?: boolean;
  cached_at?: number | null;
}

export interface CatalogApp {
  id: string;
  title: string;
  icon_url?: string;
  badge?: Badge;
  version?: string;
  min_ios?: string;
  active?: boolean;
  in_store?: boolean;
  color?: string;
  aliases?: string[];
  /** App Store ids этого приложения — по ним карточка каталога объединяется с результатом App Store. */
  app_store_ids?: string[];
  /** Bundle id версий — запасной ключ объединения, когда App Store ID неизвестен. */
  bundle_ids?: string[];
                                        
  category?: string;
                                                  
  activation?: AppActivation | null;
  /** Delivered through TestFlight instead of a signed IPA. */
  testflight?: TestFlightOffer | null;
}

export interface TestFlightOffer {
  /** Public invite link, e.g. https://testflight.apple.com/join/XXXXXXX */
  url: string;
}

                                                                            
/** Разработчик из App Store — для поиска по студии, а не по названию. */
export interface StoreDeveloper {
  artistId: string;
  name: string;
  /** Сколько приложений нашлось: видно масштаб студии прямо в списке. */
  appCount: number;
  /** До трёх значков для предпросмотра в строке результата. */
  icons: string[];
}

export interface StoreSearchApp {
  name: string;
  publisher: string;
  iconUrl: string;
  appStoreId: string;
  /** Есть у результатов iTunes; нужен, чтобы узнать приложение каталога без App Store ID. */
  bundleId?: string;
                                                                   
  removedFromStore?: boolean;
  foundOnAccount?: boolean;
}

export interface AppStoreVersion {
  version: string;
  externalVersionId: string;
  isLatest: boolean;
  alreadyOwned: boolean;

  minIos?: string;
}

export interface AppStoreVersionsPage {
  versions: AppStoreVersion[];
  hasMore: boolean;
  total: number;
  offset: number;
}

export interface AccountRestoreVersion {
  app_id: string;
  app_title: string;
  title: string;
  description?: string;
  version: string;
  bundle_id: string;
  app_store_id?: string;
  min_ios?: string;
  icon_url?: string;
  in_store: boolean;
  device_compatible?: boolean | null;
                                                        
  installed_on_device?: boolean;
  installed_version?: string;
}

export interface AccountRestoreScan {
  device_ios?: string;
  items: AccountRestoreVersion[];
                                                                    
  message?: string;
}

                                                                        
export interface PurchaseHistoryApp {
  adamId: string;
  name: string;
  artist?: string;
  artwork?: string;
  price?: string;
  date?: string;
  bundleId?: string;
}

export interface PurchaseHistoryResult {
  email: string;
  count: number;
  apps: PurchaseHistoryApp[];
  message?: string | null;
                                                              
  needs2fa?: boolean;
                                                             
  hasMore?: boolean;
                                                       
  nextBatchId?: string | null;
                                                             
  sessionSaved?: boolean;
                                      
  fromCache?: boolean;
  /** Когда список получен от Apple (unix-секунды). */
  cachedAtUnix?: number | null;
                                       
  debugLogPath?: string | null;
  /** `reportproblem` — полная история; `library` — ipatool без кода, может быть неполной. */
  source?: "reportproblem" | "library";
}

export interface AppVersion {
  version: string;
  label?: string;
  title?: string;
  description?: string;
  icon_url?: string;
  badge?: Badge;
  bundle_id?: string;
  app_store_id?: string;
  min_ios?: string;
  is_latest?: boolean;
  in_store?: boolean;
}

export interface AppInfo extends CatalogApp {
  versions?: AppVersion[];
}

export interface CatalogInstallOffer {
  app_id: string;
  app_title: string;
  title: string;
  description?: string;
  version: string;
  bundle_id: string;
  app_store_id?: string;
  min_ios?: string;
  icon_url?: string;
  in_store: boolean;
  source: "app_store" | "restore";
  message: string;
  show_account_versions: boolean;
                                                        
  installed_on_device?: boolean;
  installed_version?: string;
                                                                      
  device_compatible?: boolean | null;
  device_ios?: string;
}

export interface DeviceInfo {
  udid: string;
  product_type?: string;
  product_version?: string;
  device_name?: string;
  battery_current_capacity?: number;
                                                       
  connection?: "usb" | "wifi" | "both" | string;
}

export interface InstalledApp {
  bundle_id: string;
  name?: string;
  version?: string;
  app_store_id?: string | null;
  is_placeholder?: boolean;
}

export interface TransferAppItem {
  name: string;
  catalog_id?: string | null;
  bundle_id?: string | null;
  app_store_id?: string | null;
  version?: string | null;
}

export interface TransferPreview {
  target_device: string;
  target_udid: string;
  items: { item: TransferAppItem; status: "ready" | "installed" | "unavailable" | "incompatible"; message: string; min_ios?: string | null }[];
}

export interface BulkInstallResult {
  jobIds: string[];
  skipped: { appId: string; reason: string }[];
}

export interface CachedIpa {
  filename: string;
  path: string;
  bundle_id?: string;
  name?: string;
  version?: string;
  apple_id?: string | null;
  size: number;
  modified_at: number;
  device_compatible?: boolean | null;
}

export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type InstallJobKind = "install" | "export" | "open_exports";
export type SigningCertMode = "auto" | "free" | "paid" | "custom";

export interface SavedCertInfo {
  name: string;
  p12_path: string;
  prov_path: string;
  has_password: boolean;

  expires_at?: string | null;
}

                                                                     
export type BankKey = "sovcombank" | "rocketbank";

                                                            
export interface SignOptions {
  lower_min_ios?: boolean;
  min_ios_version?: string | null;
  file_sharing?: boolean;
  remove_device_limits?: boolean;
  change_app_name?: boolean;
  app_name?: string | null;
  change_version?: boolean;
  app_version?: string | null;
                                                     
  auto_bundle_id?: boolean;
  custom_bundle_id?: string | null;
                                                   
  force_unique_bundle?: boolean;
  strip_plugins?: boolean;
  strip_watch?: boolean;
  clear_url_schemes?: boolean;
  documents_in_place?: boolean;
  supports_opening_docs?: boolean;
  allow_http?: boolean;
  remove_orientation_lock?: boolean;
  strip_frameworks?: boolean;
}

export interface IpaInspect {
  kind: "encrypted" | "signed" | "decrypted" | "invalid" | string;
  title: string;
  explanation: string;
  needs_sign: boolean;
  app_name?: string | null;
  version?: string | null;
  bundle_id?: string | null;
  min_ios?: string | null;
  architectures?: string[];
  extensions?: string[];
  profile_expires_at?: string | null;
  warnings?: string[];
}

export interface SignAndInstallInput {
  ipa_path: string;
  udid?: string | null;
  install?: boolean;
  save_signed?: boolean;
  output_dir?: string | null;
  cert_mode?: SigningCertMode;
  cert_name?: string | null;
  custom_p12_path?: string | null;
  custom_prov_path?: string | null;
  custom_cert_password?: string | null;
  options?: SignOptions;
}

export interface SigningStatus {
  authenticated: boolean;
  email?: string | null;
  team_id?: string | null;
  team_name?: string | null;
  team_kind?: string | null;
  cert_ready: boolean;
  message?: string | null;
}

interface DownloadProgress {
  downloaded_bytes: number | null;
  total_bytes: number | null;
  speed_bps: number | null;
  eta_seconds: number | null;
  can_pause: boolean;
  paused: boolean;
}

export interface InstallJob extends Partial<DownloadProgress> {
  id: string;
  title: string;
  subtitle: string;
  phase: string;
  percent: number;
  message: string;
  status: JobStatus;
  error?: string;
  /** «Что сделать» по ошибке Apple/ipatool, подобранное в Rust (apple_errors). */
  error_hint?: string;
  created_at: number;
  kind?: InstallJobKind;
  retryable?: boolean;
}

export interface ProgressEvent extends Partial<DownloadProgress> {
  job_id: string;
  phase: string;
  percent: number;
  message: string;
  status: JobStatus;
  error?: string;
  error_hint?: string;
}

export type SessionState = "active" | "saved" | "expired" | "needs_2fa" | "damaged" | "not_saved";

export interface AppleAccountInfo {
  email: string;
  active: boolean;
  session_saved: boolean;
  session_state: SessionState;
  added_at: number;
  session_error?: string | null;
}

export interface ActionHistoryEntry {
  id: string;
  account_email?: string;
  device_udid?: string;
  title: string;
  subtitle: string;
  status: string;
  kind: string;
  finished_at: number;
}

export interface StoreRegionOption {
  code: string;
  name: string;
}

export interface GeneratedAddress {
  countryCode: string;
  countryName: string;
  street: string;
  city: string;
  postalCode: string;
  state?: string | null;
  county?: string | null;
  phoneArea: string;
  phoneNumber: string;
}

export interface StoreRegionStatus {
    countryCode: string;
    countryName: string;
    needs2fa: boolean;
    message?: string | null;
}

                                                                                  
export interface StoreRegionCacheEntry {
    email: string;
    countryCode: string;
    countryName: string;
                                     
    timestamp: number;
}

export interface ChangeRegionResult {
  ok: boolean;
  needs2fa: boolean;
  countryCode: string;
  countryName: string;
  message: string;
}

export interface AuthStatus {
  authenticated: boolean;
  email?: string;
  accounts: AppleAccountInfo[];
                                                                         
  historyPasswordSaved?: boolean;
                                                             
  historySessionSaved?: boolean;
  catalogError?: string | null;
}

                                                                 
export interface LoginAppleResult {
  email: string;
                              
  needs2fa?: boolean;
                                                                   
  historyNeeds2fa?: boolean;
                          
  historyReady?: boolean;
                                               
  historyError?: string | null;
  message?: string | null;
  catalogError?: string | null;
}

export type IpatoolKeychainMode = "random" | "custom";
/**
 * Режимы загрузки. v2 и v3 убраны 15.09.2026: ни один не знает ступени
 * updateProduct, без которой Apple не отдаёт сборки, выпущенные с начала
 * сентября. Сохранённый у пользователя выбор "v2"/"v3" приводится к "auto".
 */
export type IpatoolEngine = "auto" | "v4" | "v5";

export interface IpatoolEngineStatus {
  selected: IpatoolEngine;
  active?: IpatoolEngine | null;
}

export interface StoreRegionPlan {

  action: "owned" | "purchase" | "switch" | "unavailable";
  accountRegion?: string | null;
  accountRegionName?: string | null;
  targetRegion?: string | null;
  targetRegionName?: string | null;
  message: string;
}

export interface SignedAppRecord {
  bundle_id: string;
  title: string;
  ipa_path: string;
  udid?: string | null;
  cert_name?: string | null;
  team_kind: string;
  expires_at?: string | null;
  expires_unix?: number | null;
  signed_at: number;
  cert_mode?: string | null;
  /** Своя копия исходного IPA для переподписи. */
  source_ipa?: string | null;
  /** Apple ID, которым подписано: переподпись идёт им же. */
  apple_id?: string | null;
  team_id?: string | null;
  /** Переключатель автопереподписи у приложения; null — включено. */
  auto_resign?: boolean | null;
  resign?: ResignStatus;
}

export type ResignState =
  | "idle" | "queued" | "running" | "succeeded" | "failed"
  | "needs_auth" | "device_offline" | "limit_reached" | "no_source";

export interface ResignStatus {
  state: ResignState;
  message?: string | null;
  last_attempt?: number | null;
  last_success?: number | null;
  failures: number;
  next_attempt?: number | null;
  job_id?: string | null;
  /** usb | wifi */
  link?: string | null;
  automatic: boolean;
}

export type ResignVerdict =
  | { kind: "unsupported" }
  | { kind: "off" }
  | { kind: "unknown_expiry" }
  | { kind: "not_yet"; due_at: number }
  | { kind: "in_flight" }
  | { kind: "needs_user" }
  | { kind: "backoff"; until: number }
  | { kind: "due" };

export interface AutoResignApp extends SignedAppRecord {
  auto_enabled: boolean;
  supported: boolean;
  verdict: ResignVerdict;
  due_at?: number | null;
  source_available: boolean;
  source_kept: boolean;
  in_flight: boolean;
}

export interface DeviceLinks {
  udid: string;
  usb: boolean;
  wifi: boolean;
}

export interface AutoResignOverview {
  enabled: boolean;
  launch_at_login: boolean;
  background_enabled: boolean;
  check_interval_secs: number;
  lead_secs: number;
  last_check?: number | null;
  next_check?: number | null;
  apps: AutoResignApp[];
  needs_auth: string[];
  /** Действующие бесплатные подписи по iPhone — iOS пускает 3. */
  free_devices: { udid: string; apps: number }[];
  devices: DeviceLinks[];
  devices_error?: string | null;
}

export interface WifiStatus {
  udid: string;
  usb: boolean;
  wifi: boolean;
  /** null — не удалось узнать (нет кабеля или сопряжения). */
  wifi_sync_enabled?: boolean | null;
  message?: string | null;
}

export interface AppSettings {
  download_limit_kib: number;
  /** Автозапуск в трей и поддержание кеша FairPlay горячим. */
  background_enabled: boolean;
  /** Прокси для обращений к Apple: и наших, и движка загрузки. */
  proxy_enabled: boolean;
  /** socks5 | socks4 | http | https */
  proxy_kind: string;
  proxy_host: string;
  proxy_port: number;
  proxy_user: string;
  proxy_password: string;
  favorite_app_ids?: string[];
  /** Каталожные id, для которых не предлагать обновления («Заморозить версию»). */
  frozen_app_ids?: string[];
  auto_resign_before_expiry?: boolean;
  /** Запускать Signum при входе в систему (в трей) — для автопереподписи. */
  launch_at_login?: boolean;
  downloads_dir: string;
  exports_dir: string;
  theme: "light" | "dark" | "system";
  auto_update: boolean;
                                                                                 
  auto_purchase_new_apps: boolean;
  lite_design: boolean;
  detailed_errors: boolean;
  /** Меню разработчика: вход в видимом окне консоли (Windows). */
  visible_login_console?: boolean;
  auto_diag: boolean;
  logo_animation: boolean;
  panel_animation: boolean;
  lite_static_loaders: boolean;
  lite_reduce_motion: boolean;
  lite_simple_scrolling: boolean;
  lite_disable_blur: boolean;
  lite_disable_shadows: boolean;
  lite_flat_backgrounds: boolean;
  ipatool_keychain_mode: IpatoolKeychainMode;
  ipatool_keychain_passphrase?: string;
                                                                               
  ipatool_engine: IpatoolEngine;
  selected_device_udid?: string;
                                             
  selected_device_connection?: string;

  keep_history_session?: boolean;

  /** Как устанавливать приложения на iPhone: usb | wifi | server. */
  install_method?: "usb" | "wifi" | "server";
  /** Режим установки IPA: normal — обычный; 3u — 3uFPSync (бета). */
  install_mode?: "normal" | "3u";
  /** 32-hex FairPlay-ключ исходного Apple ID для 3u-метода. */
  three_u_source_credential?: string;
  /** UDID iPhone, для которого уже выполнена 3u-авторизация. */
  three_u_authorized_udid?: string | null;

  /** Дизайн интерфейса: основной или Windows 11 (Fluent 2). Пусто — основной. */
  design?: "default" | "win11" | "";
  /** Акцентный цвет «#rrggbb»; пусто — фирменный цвет Signum. */
  accent?: string;
}

export interface InstallServerState {
  url: string;
  canInstall: boolean;
  title: string;
  bundleId: string;
  version: string;
  size: number;
  downloaded: number;
  complete: boolean;
  stopped: boolean;
}

export interface AppVersionInfo {
  version: string;
  build: string;
  beta: boolean;
}

export interface OtaUpdateInfo {
  has_update: boolean;
  version?: string;
  build?: string;
  download_url?: string;
    notes?: string;
  mandatory: boolean;
                                                       
  platform?: "windows" | "linux" | "macos" | "android" | "unknown";
                                                                        
  release_available?: boolean;
                                                                               
  sha256?: string;
                                                    

  min_client_version?: string;
                                                                   
  client_supported?: boolean;
}

export interface ClientOutdatedInfo {
  message: string;
  min_client_version?: string;
    latest_version?: string;
  download_url?: string;
  sha256?: string;

}

export interface AppUpdateFoundEvent {
  app_id: string;
  title: string;
  bundle_id: string;
  installed_version: string;
  remote_version: string;
  in_store: boolean;
  app_store_id?: string;
  min_ios?: string;
}
