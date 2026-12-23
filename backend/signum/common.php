<?php
declare(strict_types=1);

ini_set('display_errors', '1');
ini_set('display_startup_errors', '1');
error_reporting(E_ALL);

const SIGNUM_API_VERSION = '1.2.0';
const SIGNUM_MIN_CLIENT_VERSION = '1.1.0';
const SIGNUM_RELEASE_MANIFEST = __DIR__ . '/releases.php';

function signum_base_url(): string
{
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    $dir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/signum')), '/');
    return $scheme . '://' . $host . $dir;
}

function signum_json_response(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    header('X-Signum-Api: ' . SIGNUM_API_VERSION);

    $body = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    // Catalogue JSON compresses by roughly 85%, and a full scan moves several
    // megabytes of it. Nothing upstream was compressing, so do it here — one
    // place every endpoint already goes through.
    //
    // Opt-in on purpose: clients shipped before this change do not ask for it,
    // and they must keep getting a plain body. Only a request carrying
    // ?type=gzip is compressed, so an old build can never be handed something
    // it cannot read.
    $wantsGzip = strtolower(trim((string)($_GET['type'] ?? ''))) === 'gzip';
    header('Vary: Accept-Encoding');
    if ($wantsGzip
        && $body !== false
        && strlen($body) > 1024
        && function_exists('gzencode')
        && !headers_sent()
        && !ini_get('zlib.output_compression')
    ) {
        $packed = gzencode($body, 6);
        if ($packed !== false && strlen($packed) < strlen($body)) {
            header('Content-Encoding: gzip');
            $body = $packed;
        }
    }

    header('Content-Length: ' . strlen((string)$body));
    echo $body;
    exit;
}

function signum_handle_options(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        signum_json_response(['ok' => true]);
    }
}

function signum_normalize_update_platform(?string $value): string
{
    $value = strtolower(trim((string)$value));
    $aliases = [
        'windows' => 'windows',
        'win' => 'windows',
        'desktop' => 'windows',
        'linux' => 'linux',
        'macos' => 'macos',
        'mac' => 'macos',
        'darwin' => 'macos',
        'android' => 'android',
    ];
    return $aliases[$value] ?? 'unknown';
}
function signum_client_context(): array
{
    $requestedPlatform = $_GET['platform'] ?? $_GET['os'] ?? 'windows';
    return [
        'vers' => trim((string)($_GET['vers'] ?? '')),
        'build' => trim((string)($_GET['build'] ?? '')),
        'devkey' => trim((string)($_GET['devkey'] ?? '')),
                                                                               
        'platform' => signum_normalize_update_platform((string)$requestedPlatform),
    ];
}
function signum_compare_builds(string $left, string $right): int
{
    $normalize = static function (string $value): array {
        return array_map('intval', preg_split('/\D+/', $value, -1, PREG_SPLIT_NO_EMPTY) ?: []);
    };
    $a = $normalize($left);
    $b = $normalize($right);
    $len = max(count($a), count($b));
    for ($i = 0; $i < $len; $i++) {
        $av = $a[$i] ?? 0;
        $bv = $b[$i] ?? 0;
        if ($av !== $bv) {
            return $av <=> $bv;
        }
    }
    return 0;
}

function signum_resolve_badge(array $app): string
{
    if (!empty($app['badge'])) {
        return (string)$app['badge'];
    }
    return !empty($app['in_store']) ? 'store' : 'restore';
}

   
                                   
                                                                        
   
function signum_catalog_groups(): array
{
    return [
        ['id' => 'appbank', 'title' => 'AppBank', 'priority' => 110],
        ['id' => 'sber', 'title' => 'Сбер', 'priority' => 100],
        ['id' => 'tbank', 'title' => 'Т-Банк', 'priority' => 90],
        ['id' => 'alfa', 'title' => 'Альфа', 'priority' => 80],
        ['id' => 'gazprom', 'title' => 'Газпромбанк', 'priority' => 70],
        ['id' => 'novikom', 'title' => 'Новикомбанк', 'priority' => 60],
        ['id' => 'sovcom', 'title' => 'Совкомбанк', 'priority' => 55],
        ['id' => 'zenit', 'title' => 'Зенит Банк', 'priority' => 54],
        ['id' => 'psb', 'title' => 'ПСБ', 'priority' => 52],
        ['id' => 'rsxb', 'title' => 'РСХБ', 'priority' => 51],
        ['id' => 'mkb', 'title' => 'МКБ', 'priority' => 53],
        ['id' => 'rocket', 'title' => 'Рокетбанк', 'priority' => 50],
        ['id' => 'mts', 'title' => 'МТС', 'priority' => 48],
        ['id' => 'lenta', 'title' => 'Лента', 'priority' => 45],
        ['id' => 'max', 'title' => 'Max', 'priority' => 76],
        ['id' => 'vk', 'title' => 'ВК', 'priority' => 75],
        ['id' => 'yoomoney', 'title' => 'ЮMoney', 'priority' => 40],
        ['id' => 'rutube', 'title' => 'Rutube', 'priority' => 35],
        ['id' => 'avito', 'title' => 'Авито', 'priority' => 34],
        ['id' => 'happ', 'title' => 'Happ', 'priority' => 32],
        ['id' => 'other', 'title' => 'Другие', 'priority' => 10],
    ];
}

   
                                                    
                               
                                                               
  
                                        
    
                         
                      
                                                       
                                                                         
                       
                         
                                              
                       
    
   
   
                                                                               
                                                                               
                  
  
                                                            
                                                               
                                                        
                                                                     
   
function signum_catalog_banners(): array
{
    return [
        [
            'id' => 'ios27-may-not-launch',
            'active' => true,
            'title' => 'iOS 27',
            'text' => 'На iOS 27 приложения могут не запускаться.',
            'style' => 'amber',
            'priority' => 200,
            'min_client_version' => '1.1.0',
        ],
        [
            'id' => 'tbank-new-example',
            'active' => false,
            'title' => 'Новое приложение Т-Банка в каталоге',
            'text' => 'Новую версию можно выбрать в карточке Т-Банка.',
            'style' => 'blue',
            'app_id' => 'tbank',
            'action_label' => 'Открыть каталог',
            'priority' => 100,
            'min_client_version' => '1.1.0',
            'max_client_version' => '1.1.9',
        ],
    ];
}
function signum_banner_visible_to_client(array $banner, ?string $clientVersion = null, ?string $platform = null): bool
{
    $clientVersion = trim((string)($clientVersion ?? ''));
    $platform = signum_normalize_update_platform($platform ?? 'windows');
    $minVersion = trim((string)($banner['min_client_version'] ?? ''));
    $maxVersion = trim((string)($banner['max_client_version'] ?? ''));
    $exactVersions = $banner['client_versions'] ?? [];
    $platforms = $banner['platforms'] ?? [];

    if (($minVersion !== '' || $maxVersion !== '' || (is_array($exactVersions) && $exactVersions !== [])) && $clientVersion === '') {
        return false;
    }
    if ($minVersion !== '' && signum_compare_builds($clientVersion, $minVersion) < 0) {
        return false;
    }
    if ($maxVersion !== '' && signum_compare_builds($clientVersion, $maxVersion) > 0) {
        return false;
    }
    if (is_array($exactVersions) && $exactVersions !== []) {
        $allowed = array_map(static fn($version): string => trim((string)$version), $exactVersions);
        if (!in_array($clientVersion, $allowed, true)) {
            return false;
        }
    }
    if (is_array($platforms) && $platforms !== []) {
        $allowedPlatforms = array_map('signum_normalize_update_platform', $platforms);
        if (!in_array($platform, $allowedPlatforms, true)) {
            return false;
        }
    }
    return true;
}
function signum_active_catalog_banners(?string $clientVersion = null, ?string $platform = null): array
{
    $clientVersion = $clientVersion ?? trim((string)($_GET['vers'] ?? ''));
    $platform = $platform ?? trim((string)($_GET['platform'] ?? $_GET['os'] ?? 'windows'));
    $banners = array_values(array_filter(
        signum_catalog_banners(),
        static fn(array $banner): bool => !empty($banner['active'])
            && signum_banner_visible_to_client($banner, $clientVersion, $platform)
    ));
    usort($banners, static fn(array $left, array $right): int => ((int)($right['priority'] ?? 0)) <=> ((int)($left['priority'] ?? 0)));
    return array_values(array_map(static function (array $banner): array {
        return [
            'id' => (string)($banner['id'] ?? ''),
            'title' => (string)($banner['title'] ?? ''),
            'text' => (string)($banner['text'] ?? ''),
            'style' => (string)($banner['style'] ?? 'blue'),
            'app_id' => isset($banner['app_id']) ? (string)$banner['app_id'] : null,
            'action_label' => isset($banner['action_label']) ? (string)$banner['action_label'] : null,
            'priority' => (int)($banner['priority'] ?? 0),
        ];
    }, $banners));
}
function signum_catalog_apps(): array
{
    static $catalog = null;
    if ($catalog !== null) {
        return $catalog;
    }

    $catalog = [
        'speakaboo' => [
            'id' => 'speakaboo',
            'active' => true,
            'in_store' => false,
            'title' => 'SpeakaBoo',
            'aliases' => ['Speakaboo', 'Спикабу'],
            'app_store_url' => 'https://apps.apple.com/app/id6789069556',
            'color' => '#5B4CE0',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/06/a0/86/06a0864f-baee-8eba-e4e3-556f2b266cc1/AppIcon-0-0-1x_U007epad-0-1-85-220.png/600x600bb.png',
            'priority' => 50,
            'category' => 'app',
            'versions' => [
                [
                    'title' => 'SpeakaBoo',
                    'description' => 'Снято с продажи в App Store. Ставится из покупок Apple ID.',
                    'version' => '2.1',
                    'bundle_id' => 'app.speakaboo.com',
                    'app_store_id' => '6789069556',
                    // Закрепление снято 14.09.2026: ступень ent/download с kbsync
                    // отдаёт все три сборки, включая 888913166 (2.1). Раньше
                    // Apple отвечала «No Longer Available» на всё, кроме 888049018.
                    'external_version_id' => '888913166',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],

        'max' => [
            'id' => 'max',
            'active' => true,
            // Not answered by the iTunes lookup in ru/us/tr/kz/by/am on
            // 2026-09-13, so it installs from the Apple ID's purchases.
            'in_store' => false,
            'title' => 'Max',
            'aliases' => ['MAX', 'Макс', 'МАКС', 'oneme'],
            'app_store_url' => 'https://apps.apple.com/app/id6739530834',
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e6/96/09/e6960967-dcb6-c2f3-8a3a-801a374a08fe/Placeholder.mill/0x300h.png',
            'priority' => 76,
            'category' => 'max',
            'versions' => [
                [
                    'title' => 'Max',
                    'description' => '',
                    'version' => '26.17.3',
                    'bundle_id' => 'ru.oneme.app',
                    'app_store_id' => '6739530834',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e6/96/09/e6960967-dcb6-c2f3-8a3a-801a374a08fe/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.5',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],

        'mkb' => [
            'id' => 'mkb',
            'active' => true,
            'in_store' => false,
            'title' => 'МКБ Банк',
            'aliases' => ['МКБ', 'MKB', 'Московский кредитный банк', 'MKBase'],
            'color' => '#E3000F',
            'icon_url' => 'https://cdn.appbank.pw/normal/mkb.png',
            'priority' => 53,
            'category' => 'mkb',
            // Delivered through TestFlight rather than as a signed IPA: the client
            // shows a QR with this invite instead of downloading anything.
            // 1.1.4 is the first build with the TestFlight screen.
            'min_client_version' => '1.1.4',
            'testflight' => [
                'url' => 'https://testflight.apple.com/join/uqssShGN',
            ],
            'versions' => [
                [
                    'title' => 'MKBase',
                    'description' => 'Устанавливается через TestFlight.',
                    'version' => '1.0.1',
                    'bundle_id' => 'testflight.mkbase',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f0/b2/01/f0b2019b-7203-c875-6de7-3f92bd7ece3c/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    // in_store must stay false: true would enrol the app in the
                    // background auto-purchase list and the update scanner.
                    'in_store' => false,
                    'source' => 'testflight',
                ],
            ],
        ],

        'sber' => [
            'id' => 'sber',
            'active' => true,
            'in_store' => false,
            'title' => 'СберБанк Онлайн',
            'aliases' => ['Сбер', 'Сбер Банк', 'Sber', 'Sberbank'],
            'app_store_url' => 'https://apps.apple.com/app/id1111111111',
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/main.png',
            'priority' => 100,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'Семейный Онлайн',
                    'description' => '',
                    'version' => '17.6.1',
                    'bundle_id' => 'com.inv.gen',
                    'app_store_id' => '6769745089',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e3/5a/1a/e35a1a3a-619d-a965-fe8e-7257ec8356ef/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Финансы Онлайн',
                    'description' => '',
                    'version' => '17.0.0',
                    'bundle_id' => 'com.digit.budg',
                    'app_store_id' => '6749261529',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/33/bd/c4/33bdc466-70f0-0b85-db0c-982201dbf5e7/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Активы Онлайн',
                    'description' => '',
                    'version' => '16.13.0',
                    'bundle_id' => 'com.assetsonline.ios',
                    'app_store_id' => '6742457200',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/7e/f0/e7/7ef0e7fc-8bd7-91ce-2a04-d4170c42f6ad/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бюджет Онлайн',
                    'description' => '',
                    'version' => '16.0.1',
                    'bundle_id' => 'com.budgetonline.ios',
                    'app_store_id' => '6499320220',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/48/97/cf/4897cf73-7179-c56d-979d-6b806920a28b/AppIcon-0-0-1x_U007ephone-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бюджет Онлайн',
                    'description' => '',
                    'version' => '16.0.0',
                    'bundle_id' => 'com.budgetonline.ios',
                    'app_store_id' => '6636482626',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cf/a8/36/cfa836b7-6db3-5926-f455-c8620c26b113/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Умный Онлайн',
                    'description' => '',
                    'version' => '15.10.0',
                    'bundle_id' => 'com.smartonline.myapp',
                    'app_store_id' => '6478108541',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/eb/81/6f/eb816f2b-7444-3b3e-2ce9-8937be2c9ef8/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Учёт Онлайн',
                    'description' => '',
                    'version' => '15.3.0',
                    'bundle_id' => 'com.accountingonline.app',
                    'app_store_id' => '6473541769',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/68/77/bc/6877bc7c-671e-2a9b-cc52-26770090f50d/AppIcon-1x_U007ephone-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sber-invest' => [
            'id' => 'sber-invest',
            'active' => true,
            'in_store' => false,
            'title' => 'Сбер Инвестиции',
            'aliases' => ['СберИнвестиции', 'Сбер Инвест', 'Sber Invest', 'Sber Investments', 'СберИнвестор', 'Сбер Инвестор'],
            'app_store_url' => 'https://apps.apple.com/ru/app/id6770613706',
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/invest.webp',
            'priority' => 95,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'Актив',
                    'description' => '',
                    'version' => '4.0',
                    'bundle_id' => 'app.work.folio',
                    'app_store_id' => '6770613706',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/36/57/2a/36572aa8-db86-46b7-ea75-199d9b45f2d1/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Состояние',
                    'description' => '',
                    'version' => '3.34.0',
                    'bundle_id' => 'id.drive.invest',
                    'app_store_id' => '6759408046',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/b5/22/07/b5220702-35bf-a4a7-646c-1e65c8373d06/AppIcon_appstore-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Petfolio',
                    'description' => '',
                    'version' => '3.30.0',
                    'bundle_id' => 'id.drive.invest',
                    'app_store_id' => '6756063815',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/ec/37/8a/ec378a05-4d81-8b66-29ce-d66a49ffb655/AppIcon_appstore-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'DriveInvest',
                    'description' => '',
                    'version' => '3.27.0',
                    'bundle_id' => 'id.drive.invest',
                    'app_store_id' => '6748446597',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/8d/c8/2d/8dc82da3-3ccf-19f0-da30-1bd0533b1517/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Стратегия',
                    'description' => '',
                    'version' => '3.19.1',
                    'bundle_id' => 'com.sudoku.strategy',
                    'app_store_id' => '6741842732',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/3e/67/3a/3e673adf-0589-2f31-9957-fc54573bdbd1/AppIcon_appstore-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Инвестиции',
                    'description' => '',
                    'version' => '3.15.0',
                    'bundle_id' => 'kg.investments.sphere',
                    'app_store_id' => '6479963271',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/85/b3/e1/85b3e169-3232-d1d5-5c58-fc4318cf9f99/AppIcon_appstore-0-0-1x_U007ephone-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sber-biz' => [
            'id' => 'sber-biz',
            'active' => true,
            'in_store' => false,
            'title' => 'СберБизнес',
            'aliases' => ['Сбер Бизнес', 'Sber Business', 'SberBiz', 'Сбербизнес'],
            'app_store_url' => null,
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/biz.webp',
            'priority' => 94,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'AI dente',
                    'description' => '',
                    'version' => '4.00.0',
                    'bundle_id' => 'kz.recipes.prom',
                    'app_store_id' => '6762198617',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/79/4e/8a/794e8afd-18bd-eea4-8da0-84bde89f28cb/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Firma',
                    'description' => '',
                    'version' => '3.73.0',
                    'bundle_id' => 'kg.firma.prom',
                    'app_store_id' => '6755140000',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/11/66/74/116674a8-c5ac-e9b5-95fd-f7e7c4929972/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес-поток',
                    'description' => '',
                    'version' => '3.67.0',
                    'bundle_id' => 'ru.bflow.prom',
                    'app_store_id' => '6744931917',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/41/ee/bd/41eebd49-d31e-60f9-52f0-d7b2fc078b24/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес-паспорт',
                    'description' => '',
                    'version' => '3.63.0',
                    'bundle_id' => 'ru.businesspass.prom',
                    'app_store_id' => '6739614208',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/38/13/a1/3813a1de-2e5a-253d-b6a4-09d529b45352/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sber-kids' => [
            'id' => 'sber-kids',
            'active' => true,
            'in_store' => false,
            'title' => 'СберKids',
            'aliases' => ['Сбер Кидс', 'SberKids', 'Sber Kids', 'Сберкидс'],
            'app_store_url' => null,
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/kids/main.png',
            'priority' => 93,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'SpeakaBoo',
                    'description' => '',
                    'version' => '5.15.0',
                    'bundle_id' => 'app.speakaboo.com',
                    'app_store_id' => '6789069556',
                    'icon_url' => 'https://cdn.appbank.pw/fake/icon_d53830f3b1.webp',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'BookTracker: Reading Room',
                    'description' => '',
                    'version' => '5.12.0',
                    'bundle_id' => 'kz.erzhan.booktracker',
                    'app_store_id' => '6784657360',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/25/d5/c7/25d5c75b-cd0f-374f-9e23-7cba20f35cfa/AppIcon-0-0-1x_U007epad-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Smart Quiz',
                    'description' => '',
                    'version' => '5.10.1',
                    'bundle_id' => 'smquiz.smquiz.smquiz',
                    'app_store_id' => '6760183578',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/b2/a9/cc/b2a9ccde-08e2-b90e-1cd0-46ab2b4c6943/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'пулп',
                    'description' => '',
                    'version' => '5.5.5',
                    'bundle_id' => 'com.superpulp.pulp',
                    'app_store_id' => '6752469817',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/25/ca/dc/25cadc57-41e6-1855-47ab-8d9a25334ab9/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Kids копи и обучайся',
                    'description' => '',
                    'version' => '4.2.0',
                    'bundle_id' => 'com.kidseducation.kids',
                    'app_store_id' => '6443843135',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/fc/dc/99/fcdc9921-a2a2-926c-0ef9-55431f6e1b0a/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'СберKids',
                    'description' => '',
                    'version' => '2.19.2',
                    'bundle_id' => 'ru.sberbank.sberkids',
                    'app_store_id' => '1407713839',
                    'icon_url' => 'https://is5-ssl.mzstatic.com/image/thumb/Purple116/v4/8f/93/6d/8f936d8d-638d-366a-da7c-1503b1e40c61/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sber-mobile' => [
            'id' => 'sber-mobile',
            'active' => true,
            'in_store' => true,
            'title' => 'СберМобайл',
            'aliases' => ['Сбер Мобайл', 'SberMobile', 'Sber Mobile', 'Сбермобайл'],
            'app_store_url' => null,
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/mobile/main.jpg',
            'priority' => 92,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'Мобио',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'ru.tele-tie.app',
                    'app_store_id' => '6763622616',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/3a/94/90/3a9490f4-6eb7-92d0-721e-b99dcb671cf4/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => true,
                ],
                [
                    'title' => 'Фокус: цифровой детокс',
                    'description' => '',
                    'version' => '1.0.1',
                    'bundle_id' => 'ru.digitdetox.app',
                    'app_store_id' => '6760995523',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/a4/e2/af/a4e2af9d-191a-0ef1-7204-009a68ceb50b/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Карта вышек',
                    'description' => '',
                    'version' => '2.6',
                    'bundle_id' => 'ru.cell.towers',
                    'app_store_id' => '6748470428',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/0d/88/d3/0d88d36a-3e04-fb2f-2a6d-c5945bd70276/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Карта покрытия',
                    'description' => '',
                    'version' => '1.7',
                    'bundle_id' => 'com.multimob',
                    'app_store_id' => '6444006174',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/2b/c4/fb/2bc4fb62-c81e-e6fd-97fa-17615e4750ee/AppIcon-0-1x_U007emarketing-0-10-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Карта связи',
                    'description' => '',
                    'version' => '1.3.3',
                    'bundle_id' => 'com.wheresignal',
                    'app_store_id' => '6496866404',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/06/d6/81/06d68147-10b6-b6d1-5999-3c4418107fa7/AppIcon-0-0-1x_U007ephone-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'СберМобайл',
                    'description' => '',
                    'version' => '1.2.7',
                    'bundle_id' => 'ru.sbertelecom.app',
                    'app_store_id' => '1484687078',
                    'icon_url' => 'https://is3-ssl.mzstatic.com/image/thumb/Purple116/v4/32/27/a7/3227a7c5-5dcd-2128-1c74-379ef63fd9f2/AppIcon-1x_U007emarketing-0-10-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sber-domclick' => [
            'id' => 'sber-domclick',
            'active' => true,
            'in_store' => false,
            'title' => 'ДомКлик',
            'aliases' => ['Дом Клик', 'DomClick', 'Dom Click', 'ДКлик', 'DClick'],
            'app_store_url' => null,
            'color' => '#21A038',
            'icon_url' => 'https://cdn.appbank.pw/normal/sber/domclick/main.png',
            'priority' => 91,
            'category' => 'sber',
            'versions' => [
                [
                    'title' => 'Дом семьи',
                    'description' => '',
                    'version' => '1.0',
                    'bundle_id' => 'com.bageologyapp',
                    'app_store_id' => '6760753007',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/f3/94/df/f394dfb3-2a54-0339-ab56-05fb8c16de86/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Дом Гид',
                    'description' => '',
                    'version' => '1.2',
                    'bundle_id' => 'com.cxplaceshouse',
                    'app_store_id' => '6756063248',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/d0/3f/24/d03f243e-e416-0529-878b-d07e250e0a35/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Дом счастья: трекер настроения',
                    'description' => '',
                    'version' => '1.2',
                    'bundle_id' => 'com.greenmood',
                    'app_store_id' => '6755679069',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/7e/0b/ee/7e0beeba-d110-45dd-a79c-c61c5b15f2aa/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Дом Лака',
                    'description' => '',
                    'version' => '1.2',
                    'bundle_id' => 'com.houselak',
                    'app_store_id' => '6746125149',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/5a/5c/aa/5a5caa19-b510-8162-d54c-7a0a4d34e6d0/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ДКлик. Купить недвижимость',
                    'description' => '',
                    'version' => '9.20.0',
                    'bundle_id' => 'com.dclick',
                    'app_store_id' => '1660762523',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f8/c0/15/f8c01560-25fc-59ce-f1aa-688a36fb9e24/AppIcon-0-0-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ДомКлик',
                    'description' => '',
                    'version' => '8.48.1',
                    'bundle_id' => 'com.domclick',
                    'app_store_id' => '1143031400',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple112/v4/20/76/27/207627ab-dddf-fb0f-b6ac-1b70f5d7bf7c/AppIcon-1x_U007emarketing-0-10-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'alfa' => [
            'id' => 'alfa',
            'active' => true,
            'in_store' => false,
            'title' => 'Альфа-Банк',
            'aliases' => ['Альфа Банк', 'Альфабанк', 'Alfa Bank', 'Alfabank', 'Alpha Bank'],
            'app_store_url' => null,
            'color' => '#EF3124',
            'icon_url' => 'https://cdn.appbank.pw/normal/alfa/main.png',
            'priority' => 90,
            'category' => 'alfa',
            'versions' => [
                [
                    'title' => 'Апрейгд',
                    'description' => '',
                    'version' => '16.4.0',
                    'bundle_id' => 'com.advancy.app',
                    'app_store_id' => '6774584229',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/9b/8f/36/9b8f3666-8b8f-4abc-7f93-18007d11ed87/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Холдер',
                    'description' => '',
                    'version' => '16.02.0',
                    'bundle_id' => 'com.aholder.app',
                    'app_store_id' => '6764576497',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/85/dc/8f/85dc8f8d-97d3-f357-51ca-41d72ef49b8a/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Kluch',
                    'description' => '',
                    'version' => '15.02.0',
                    'bundle_id' => 'com.kluch.app',
                    'app_store_id' => '6746730236',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/fc/a9/6a/fca96ace-9914-12fd-f9d6-755b3efb0e44/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'А-Интерьер',
                    'description' => '',
                    'version' => '14.10.0',
                    'bundle_id' => 'com.a-interior.app',
                    'app_store_id' => '6755510943',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ab/fc/d3/abfcd368-af56-911c-7f35-25694a39a0e8/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Альфото',
                    'description' => '',
                    'version' => '14.10.0',
                    'bundle_id' => 'com.alfoto.app',
                    'app_store_id' => '6755534634',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/1d/60/8f/1d608f1b-46f9-fa02-4ef0-27ae06355d60/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Делим вместе',
                    'description' => '',
                    'version' => '14.8.0',
                    'bundle_id' => 'com.splitactivities.app',
                    'app_store_id' => '6739035108',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/67/a4/7e/67a47e74-9e24-4cf5-b7e5-fa357143397b/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Финментор',
                    'description' => '',
                    'version' => '14.5.0',
                    'bundle_id' => 'com.smartfinancementor.app',
                    'app_store_id' => '6737874912',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/e3/aa/d8/e3aad86d-3c20-0479-dd7c-46ea17b5b5ea/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Деньги есть',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.assistmekz.app',
                    'app_store_id' => '6462336276',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/bf/a1/1d/bfa11dca-aad9-55c9-6fb6-5a05f22036c0/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Деньги в порядке',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.cashliner.app',
                    'app_store_id' => '6449542227',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple116/v4/7e/fa/7f/7efa7f0e-2082-4bda-7842-804e81a22567/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Вместе: Учет расходов',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.triptally.app',
                    'app_store_id' => '6737874912',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/6a/85/0d/6a850d5d-77c5-5091-56b1-9a375f053840/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '14.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Деньги всем',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.kittycash.app',
                    'app_store_id' => '6444695749',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple112/v4/2a/79/94/2a7994e6-5383-29ef-f2a7-a9b08afcbc48/AppIconAKittyCash-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '13.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Деньги пришли',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.aconcierge.app',
                    'app_store_id' => '1633409806',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple112/v4/79/b6/3f/79b63f41-04fb-3f70-a058-d6b6bd8e9199/AppIconAConcierge-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '13.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Альфа Банк',
                    'description' => '',
                    'version' => '13.5.0',
                    'bundle_id' => 'com.alfabank.app',
                    'app_store_id' => '353127685',
                    'icon_url' => 'https://is4-ssl.mzstatic.com/image/thumb/Purple122/v4/fd/19/c6/fd19c6ee-4c7e-d1e7-887b-e2ed052d56b0/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '13.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'alfa-invest' => [
            'id' => 'alfa-invest',
            'active' => true,
            'in_store' => false,
            'title' => 'Альфа Инвестиции',
            'aliases' => [
                'Альфа-Инвестиции',
                'АльфаИнвестиции',
                'Alfa Invest',
                'Alfa Investments',
                'A-Invest',
            ],
            'app_store_url' => null,
            'color' => '#EF3124',
            'icon_url' => 'https://is5-ssl.mzstatic.com/image/thumb/Purple112/v4/d6/03/55/d60355fa-1c9e-c858-4959-40168f637732/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
            'priority' => 89,
            'category' => 'alfa',
            'versions' => [
                [
                    'title' => 'Инвестпоток',
                    'description' => '',
                    'version' => '1.6',
                    'bundle_id' => 'com.checkinvest.app',
                    'app_store_id' => '6760697957',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/d2/59/0f/d2590fc5-e45c-1482-802b-7e4e01a4c23a/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ToRefresh',
                    'description' => '',
                    'version' => '1.3',
                    'bundle_id' => 'md.elvisanatol.torefresh',
                    'app_store_id' => '6757861605',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/3c/05/d9/3c05d995-df1f-f562-996f-84ca2cfa5e5d/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'My Products',
                    'description' => '',
                    'version' => '1.3.2',
                    'bundle_id' => 'com.myproducts',
                    'app_store_id' => '6747703692',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/1d/2c/b4/1d2cb41f-bf59-916a-8fee-e87370ac1a41/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Forward!',
                    'description' => '',
                    'version' => '3.11.1',
                    'bundle_id' => 'com.forward',
                    'app_store_id' => '6479983451',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b0/5e/dd/b05edd86-e766-0719-ff82-9c6301812e6f/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Совпало',
                    'description' => '',
                    'version' => '3.0',
                    'bundle_id' => 'com.coincidence',
                    'app_store_id' => '6476162162',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/38/81/f7/3881f79f-4339-2daa-bc1c-d8467f38abbc/AppIcon-1x_U007epad-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'My Fresh Ideas',
                    'description' => '',
                    'version' => '2.1.0',
                    'bundle_id' => 'com.mfi.app',
                    'app_store_id' => '6468820116',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/55/fa/3e/55fa3efc-497a-b327-1694-76c497005198/AppIcon-1x_U007epad-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Visionary - go into the future',
                    'description' => '',
                    'version' => '1.8',
                    'bundle_id' => 'com.visionary.app',
                    'app_store_id' => '1662440448',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/29/55/65/29556520-a05e-c4cf-c8d7-8c816433e978/AppIcon-1x_U007epad-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Альфа Инвестиции',
                    'description' => '',
                    'version' => '2.17.0',
                    'bundle_id' => 'com.ainvest.app',
                    'app_store_id' => '1187815798',
                    'icon_url' => 'https://is5-ssl.mzstatic.com/image/thumb/Purple112/v4/d6/03/55/d60355fa-1c9e-c858-4959-40168f637732/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'alfa-business' => [
            'id' => 'alfa-business',
            'active' => true,
            'in_store' => false,
            'title' => 'Альфа-Бизнес',
            'aliases' => [
                'Альфа Бизнес',
                'АльфаБизнес',
                'Alfa Business',
                'Alfa Biz',
                'A-Business',
            ],
            'app_store_url' => null,
            'color' => '#EF3124',
            'icon_url' => 'https://cdn.appbank.pw/normal/alfa/business.png',
            'priority' => 88,
            'category' => 'alfa',
                                                         
            'versions' => [
                [
                    'title' => 'На связи',
                    'description' => '',
                    'version' => '1.1.1',
                    'bundle_id' => 'com.intouch.app',
                    'app_store_id' => '6773238229',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/fd/99/80/fd998093-6c38-7880-f19c-7745b8e2f042/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес Пульс',
                    'description' => '',
                    'version' => '1.2.0',
                    'bundle_id' => 'com.businesspulse.app',
                    'app_store_id' => '6763012218',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e7/aa/cc/e7aacc9b-ed2f-f0a8-ed1a-772c4574ef0d/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес-связи',
                    'description' => '',
                    'version' => '1.2.0',
                    'bundle_id' => 'com.businessties.app',
                    'app_store_id' => '6761367925',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/15/46/17/15461741-f2d0-76e7-6643-1c0e97d17d90/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес - треки',
                    'description' => '',
                    'version' => '1.1.0',
                    'bundle_id' => 'com.bistracks.app',
                    'app_store_id' => '6759642222',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/07/53/43/0753432a-9170-7959-a887-3c9481fd8877/AppIcon-0-0-1x_U007epad-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес как есть',
                    'description' => '',
                    'version' => '1.2.0',
                    'bundle_id' => 'com.bizbalance.app',
                    'app_store_id' => '6748381989',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/87/bf/00/87bf006b-ea61-572c-af1e-6d52fcb65cf3/AppIcon-0-0-1x_U007epad-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бизнес в Цифрах',
                    'description' => '',
                    'version' => '1.4.1',
                    'bundle_id' => 'com.numetrica.app',
                    'app_store_id' => '6741105552',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/7e/6a/f3/7e6af389-f990-d8be-fd64-ee6cddfa1aee/AppIcon-0-0-1x_U007epad-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Активный бизнес',
                    'description' => '',
                    'version' => '1.3.0',
                    'bundle_id' => 'com.activebusiness.app',
                    'app_store_id' => '6740761952',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/09/38/b6/0938b6e2-01f2-48a5-9d9c-53cc25bda053/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'К успеху',
                    'description' => '',
                    'version' => '1.5.0',
                    'bundle_id' => 'com.stepwiser.app',
                    'app_store_id' => '6739841170',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/02/40/ac/0240ac44-6d46-d6ca-84f2-19f3e3c07e15/AppIcon-0-0-1x_U007epad-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Курс Бизнеса',
                    'description' => '',
                    'version' => '1.10.1',
                    'bundle_id' => 'com.investpartner.app',
                    'app_store_id' => '6462882954',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/8a/bb/99/8abb99c3-6809-8770-dce9-62e7ae2fcb3b/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'По делу',
                    'description' => '',
                    'version' => '2.0.0',
                    'bundle_id' => 'com.businessstart.app',
                    'app_store_id' => '6456481293',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple122/v4/de/4b/4c/de4b4c20-ae8a-f146-2170-1d0f78876d1c/AppIcon-1x_U007epad-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Просто Бизнес',
                    'description' => '',
                    'version' => '12.10.0',
                    'bundle_id' => 'com.prostobiznes.app',
                    'app_store_id' => '1634185342',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple122/v4/8b/47/fb/8b47fb64-11ea-7d32-cbc7-75eac66eecd2/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Я в деле',
                    'description' => '',
                    'version' => '1.0',
                    'bundle_id' => 'com.yavdele.app',
                    'app_store_id' => '1642521953',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple122/v4/6c/3d/97/6c3d979d-f079-c0c1-1950-f4bd998ec838/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Альфа-Бизнес Мобайл',
                    'description' => '',
                    'version' => '12.3.1',
                    'bundle_id' => 'com.alfabusiness.app',
                    'app_store_id' => '555970430',
                    'icon_url' => 'https://is2-ssl.mzstatic.com/image/thumb/Purple122/v4/dd/f1/07/ddf107c1-4e0e-f5a5-f6ad-b4f8e4334f63/AppIcon-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'tbank' => [
            'id' => 'tbank',
            'active' => true,
            'in_store' => false,
            'title' => 'Т-Банк',
            'aliases' => ['Т Банк', 'Тбанк', 'Тинькофф', 'T-Bank', 'T Bank', 'Tinkoff'],
            'app_store_url' => null,
            'color' => '#FFDD2D',
            'icon_url' => 'https://cdn.appbank.pw/normal/tbank/main.png',
            'priority' => 85,
            'category' => 'tbank',
            'versions' => [
                [
                    'title' => 'SpotLuna',
                    'description' => '',
                    'version' => '8.0.1',
                    'bundle_id' => 'app.cleanorder.hudorban',
                    'app_store_id' => '6755181069',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/c3/b2/27/c3b22765-36fb-fa82-369a-66494aefdcd5/CoreBadgeCleanOrder-0-0-1x_U007epad-0-1-85-220.png/0x500h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],  
                [
                    'title' => 'Craftersy',
                    'description' => '', 
                    'version' => '7.35.6', 
                    'bundle_id' => 'app.craftersy', 
                    'app_store_id' => '6756064549', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/64/43/0d/64430d6a-26d5-226e-5696-0b2553b2b28e/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'K8CHEN PRO',
                    'description' => '',
                    'version' => '8.0.1',
                    'bundle_id' => 'com.kitchen.brief',
                    'app_store_id' => '6785551921',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/95/cd/ac/95cdac26-6510-ea41-9033-28bcf05ea456/LogoMainKitchenBrief-0-0-1x_U007epad-0-1-85-220.png/0x500h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                    'active' => true,
                ],                [
                    'title' => 'Air Pilot Log',
                    'description' => '', 
                    'version' => '7.39.1', 
                    'bundle_id' => 'balloon.pilot.log', 
                    'app_store_id' => '6778332772', 
                    'icon_url' => 'https://is2-ssl.mzstatic.com/image/thumb/Purple211/v4/a1/2a/eb/a12aeb30-129d-3cd6-78eb-2855e53afe75/PrincipalBalloonPilotLogLogo-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Toastmas',
                    'description' => '', 
                    'version' => '7.36.1', 
                    'bundle_id' => 'com.toastmaster.app', 
                    'app_store_id' => '6774629936', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/68/58/55/685855ad-6f7c-2837-989b-08d686ea0ece/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Forest Saving App',
                    'description' => '', 
                    'version' => '7.37.2', 
                    'bundle_id' => 'app.forest.saving.app', 
                    'app_store_id' => '6761527859', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/34/b0/62/34b06202-0ca1-9fdf-fcd6-4e8b06fd0d0c/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'GreenTem',
                    'description' => '', 
                    'version' => '7.35.9', 
                    'bundle_id' => 'app.greentem', 
                    'app_store_id' => '6766238990', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/45/7e/79/457e7998-fd23-4d89-8f62-e9d0f4f7f586/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'ElevatorOps',
                    'description' => '', 
                    'version' => '7.35.8', 
                    'bundle_id' => 'app.elevatorops', 
                    'app_store_id' => '6762190234', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/fa/f5/47/faf547ff-5f39-c51d-e208-7107e583f184/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Fun Manager App',
                    'description' => '', 
                    'version' => '7.35.7', 
                    'bundle_id' => 'app.fun.manager.app', 
                    'app_store_id' => '6762117563', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/68/bd/a7/68bda7de-0ed5-7132-80e7-eb1143db708a/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'CommissionT',
                    'description' => '', 
                    'version' => '7.35.5', 
                    'bundle_id' => 'app.commissiont', 
                    'app_store_id' => '6761604940', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/fd/4b/e7/fd4be748-4af2-9654-74ec-bf855988ab54/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Access Service Tm',
                    'description' => '', 
                    'version' => '7.35.4', 
                    'bundle_id' => 'app.access.service.tm', 
                    'app_store_id' => '6761418780', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/1a/66/00/1a6600e2-72c5-83bf-a07b-d9d48fb871bb/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'RentT',
                    'description' => '', 
                    'version' => '7.35.3', 
                    'bundle_id' => 'app.rentt', 
                    'app_store_id' => '6760185460', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/cf/16/cb/cf16cba8-4466-50d9-41a5-3e71aa28d8f2/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Technical Planning Club',
                    'description' => '', 
                    'version' => '7.35.2', 
                    'bundle_id' => 'app.technical.planning.club', 
                    'app_store_id' => '6761485456', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/39/fc/88/39fc88c1-44db-46f8-6649-544234710eb8/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Rafting Guide',
                    'description' => '', 
                    'version' => '7.35.1', 
                    'bundle_id' => 'app.rafting.guide', 
                    'app_store_id' => '6761258143', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/0d/9d/61/0d9d614e-6ce7-be44-abec-dd9c492b13b8/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TuneSpec',
                    'description' => '', 
                    'version' => '7.35.0', 
                    'bundle_id' => 'app.tunespec', 
                    'app_store_id' => '6760763446', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/11/09/4f/11094f4f-da4c-0e07-c696-3cef93cf4468/MasterTunerMarkSupreme-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Simple Tasting',
                    'description' => '', 
                    'version' => '7.34.9', 
                    'bundle_id' => 'app.simple.tasting', 
                    'app_store_id' => '6759609168', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/b8/cb/e4/b8cbe408-ab4c-c729-4ca5-c0a1b245bbbf/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TApp',
                    'description' => '', 
                    'version' => '7.34.8', 
                    'bundle_id' => 'app.tapp', 
                    'app_store_id' => '6759097598', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/5c/5a/db/5c5adb44-b3ca-1f20-b58c-4aefa6538a3c/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'CraftsT',
                    'description' => '', 
                    'version' => '7.34.7', 
                    'bundle_id' => 'app.craftst', 
                    'app_store_id' => '6759331915', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/d7/8a/d9/d78ad99f-868a-ace7-eb05-2037f4629d5a/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Ground',
                    'description' => '', 
                    'version' => '7.34.6', 
                    'bundle_id' => 'app.t.ground', 
                    'app_store_id' => '6759966180', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/38/73/2f/38732fba-c58f-cfef-5a8f-107f0d8cbf7d/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'PiloT',
                    'description' => '', 
                    'version' => '7.34.5', 
                    'bundle_id' => 'app.pilot', 
                    'app_store_id' => '6755153586', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/c9/1e/15/c91e15ed-29d2-3924-8194-f2502adb6d7a/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TLog',
                    'description' => '', 
                    'version' => '7.34.4', 
                    'bundle_id' => 'app.tlog', 
                    'app_store_id' => '6755309294', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/21/7a/06/217a0673-e064-4ca9-b4bf-25b8a691dc91/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Track',
                    'description' => '', 
                    'version' => '7.34.3', 
                    'bundle_id' => 'app.t.track', 
                    'app_store_id' => '6749892776', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/fe/f7/ec/fef7ec01-c4da-6a28-eb6a-30a7b88f3937/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Reporter',
                    'description' => '', 
                    'version' => '7.34.2', 
                    'bundle_id' => 'app.t.reporter', 
                    'app_store_id' => '6747712981', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/e7/54/35/e754355d-130b-0074-5766-4c69cdd24611/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'WildT',
                    'description' => '', 
                    'version' => '7.34.1', 
                    'bundle_id' => 'app.wildt', 
                    'app_store_id' => '6760174156', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/d9/e3/f2/d9e3f2e4-cc65-608b-46f5-480860ce8fc3/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Drive T',
                    'description' => '', 
                    'version' => '7.34.0', 
                    'bundle_id' => 'app.drive.t', 
                    'app_store_id' => '6760469916', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/b6/35/d9/b635d931-e7a7-b28b-7d3b-44acebff988a/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'FlowerT',
                    'description' => '', 
                    'version' => '7.33.9', 
                    'bundle_id' => 'app.flowert', 
                    'app_store_id' => '6757754381', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/57/84/73/5784735b-c06c-3ccd-a945-c40053d9b267/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'FishT',
                    'description' => '', 
                    'version' => '7.33.8', 
                    'bundle_id' => 'app.fisht', 
                    'app_store_id' => '6759386881', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/80/4d/42/804d4232-652c-7405-3b35-5d9c5be21e44/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'EcoT',
                    'description' => '', 
                    'version' => '7.33.7', 
                    'bundle_id' => 'app.ecot', 
                    'app_store_id' => '6753774204', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/b5/0c/9e/b50c9e13-4a76-12ab-1a5e-ce5ef2ce6a6b/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'YellowT',
                    'description' => '', 
                    'version' => '7.33.6', 
                    'bundle_id' => 'app.yellowt', 
                    'app_store_id' => '6758323750', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/5a/95/46/5a954636-4598-4bdb-72a1-692388258061/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Frame',
                    'description' => '', 
                    'version' => '7.33.5', 
                    'bundle_id' => 'app.t.frame', 
                    'app_store_id' => '6758455855', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/9e/79/15/9e79150e-f5a0-a6e0-9994-e0d387332967/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Private T',
                    'description' => '', 
                    'version' => '7.33.4', 
                    'bundle_id' => 'app.private.t', 
                    'app_store_id' => '6756975273', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/31/be/fa/31befa4a-792e-622d-76ef-3e2d88c56b30/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TShare',
                    'description' => '', 
                    'version' => '7.33.3', 
                    'bundle_id' => 'app.tshare', 
                    'app_store_id' => '6757425934', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/d5/d7/fa/d5d7fa7c-3f60-a10e-de75-4d70cfc677ae/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Magnet T',
                    'description' => '', 
                    'version' => '7.33.2', 
                    'bundle_id' => 'app.magnet.t', 
                    'app_store_id' => '6755954281', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/7f/f6/19/7ff61978-8f1b-5d14-9f74-6cadff290b35/PrincipalSignMagnetMemory-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Airflows',
                    'description' => '', 
                    'version' => '7.33.1', 
                    'bundle_id' => 'app.airflows', 
                    'app_store_id' => '6756922983', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/de/6c/0a/de6c0a49-94f4-5410-a045-36bcc26b6d8e/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'CrustyT',
                    'description' => '', 
                    'version' => '7.33.0', 
                    'bundle_id' => 'app.crustyt', 
                    'app_store_id' => '6757189187', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/52/45/a3/5245a3d3-1747-f3cb-3d62-4647c8554531/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Qusterlin',
                    'description' => '', 
                    'version' => '7.32.9', 
                    'bundle_id' => 'app.qusterlin', 
                    'app_store_id' => '6756070894', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/35/a4/83/35a48342-cb49-4d31-44b4-aa69d8f4e5d7/Placeholder.mill/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Code',
                    'description' => '', 
                    'version' => '7.32.8', 
                    'bundle_id' => 'app.t.code', 
                    'app_store_id' => '6756432729', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/d3/79/74/d3797478-0ce7-f49b-a7a6-e13791c4da05/GlyphPrimaryPromoCode-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Equip',
                    'description' => '', 
                    'version' => '7.32.7', 
                    'bundle_id' => 'app.t.equip', 
                    'app_store_id' => '6756650929', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/61/6b/81/616b8112-5af4-0bca-ef1c-956f874cb824/PrincipalToolCareIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Guide',
                    'description' => '', 
                    'version' => '7.32.6', 
                    'bundle_id' => 'app.t.guide', 
                    'app_store_id' => '', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/13/f3/b1/13f3b1ae-4baa-151b-f659-182fb44ae7af/FilterCarePrimeLogo-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Filter T',
                    'description' => '', 
                    'version' => '7.32.5', 
                    'bundle_id' => 'app.filter.t', 
                    'app_store_id' => '6756361699', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/13/f3/b1/13f3b1ae-4baa-151b-f659-182fb44ae7af/FilterCarePrimeLogo-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T-Ento',
                    'description' => '', 
                    'version' => '7.32.4', 
                    'bundle_id' => 'app.t.ento', 
                    'app_store_id' => '6755967075', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/00/4d/9d/004d9dea-2854-b15d-dd23-4a332aa730e9/CentralEmblemBugsSearch-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T-Touch',
                    'description' => '', 
                    'version' => '7.32.3', 
                    'bundle_id' => 'app.t.touch', 
                    'app_store_id' => '', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cf/a6/63/cfa6632b-27dc-0381-2d9e-606dd8e7665e/GraphicHeadKombuchaLab-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T-Fin',
                    'description' => '', 
                    'version' => '7.32.2', 
                    'bundle_id' => 'app.t.fin', 
                    'app_store_id' => '6756617155', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cf/a6/63/cfa6632b-27dc-0381-2d9e-606dd8e7665e/GraphicHeadKombuchaLab-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Press Notebook',
                    'description' => '', 
                    'version' => '7.32.1', 
                    'bundle_id' => 'app.press.notebook', 
                    'app_store_id' => '6755595600', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/13/e0/c7/13e0c7ba-23b7-02b3-5168-bc6760e67578/KeyPressNotebookEmblem-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'NovaBattler',
                    'description' => '', 
                    'version' => '7.32.0', 
                    'bundle_id' => 'app.novabattler', 
                    'app_store_id' => '6755433652', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/6c/58/22/6c582220-9759-6ba6-e3d1-cd0378287aaf/GamingSensePictureHead-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'GlossFlow',
                    'description' => '', 
                    'version' => '7.31.9', 
                    'bundle_id' => 'app.glossflow', 
                    'app_store_id' => '6755186305', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/41/d5/f1/41d5f1a2-86f1-e35b-e936-e7816c0bf216/CarWasherPrincipalStamp-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'ActorJournal',
                    'description' => '', 
                    'version' => '7.31.8', 
                    'bundle_id' => 'app.actorjournal', 
                    'app_store_id' => '6755033530', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/4e/86/24/4e8624d5-7243-6123-8648-072e212ada8c/ActorJournalAppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Crafts',
                    'description' => '', 
                    'version' => '7.31.7', 
                    'bundle_id' => 'app.crafts', 
                    'app_store_id' => '6755148640', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/51/c0/96/51c09678-122d-47ab-bd7e-b272d441f9c2/GlyphCraftAngleChief-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Family',
                    'description' => '', 
                    'version' => '7.31.6', 
                    'bundle_id' => 'app.t.family', 
                    'app_store_id' => '6754701887', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/3d/3a/16/3d3a16b8-2e6a-195c-cf4c-19e40513b3b5/FamilyRelateIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TReturn',
                    'description' => '', 
                    'version' => '7.31.5', 
                    'bundle_id' => 'app.treturn', 
                    'app_store_id' => '6755111330', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cc/4f/e6/cc4fe6b9-e6d3-77be-eaa1-92c38f32f280/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'TBalance',
                    'description' => '', 
                    'version' => '6.33', 
                    'bundle_id' => 'app.tbalance', 
                    'app_store_id' => '6477708499', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/45/f7/90/45f7901a-23f6-5004-b7e6-28aab2c1fef2/SplitBillAppIcon-1x_U007emarketing-0-7-0-0-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'The Birds Voices',
                    'description' => '', 
                    'version' => '7.20.2', 
                    'bundle_id' => 'app.thebirds.voices', 
                    'app_store_id' => '6753805477', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/ae/96/71/ae9671b5-77a9-909e-95c0-7c32e792e709/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Cliff',
                    'description' => '', 
                    'version' => '7.31.4', 
                    'bundle_id' => 'app.t.cliff', 
                    'app_store_id' => '', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ee/b4/17/eeb41754-dd36-9669-5b09-2c2705f407c8/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'ExitKin',
                    'description' => '', 
                    'version' => '7.31.3', 
                    'bundle_id' => 'app.exitkin', 
                    'app_store_id' => '6752874771', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ee/b4/17/eeb41754-dd36-9669-5b09-2c2705f407c8/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'VibroGym',
                    'description' => '', 
                    'version' => '7.31.2', 
                    'bundle_id' => 'app.vibrogym', 
                    'app_store_id' => '6751124587', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/d7/67/d7/d767d7b7-e956-a530-60b6-e8d5875e9860/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Weave',
                    'description' => '', 
                    'version' => '7.20.1', 
                    'bundle_id' => 'app.weave', 
                    'app_store_id' => '6754170278', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/e8/d8/5e/e8d85e00-2472-d15d-635a-baaebbd1a240/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'U Wheels',
                    'description' => '', 
                    'version' => '7.19.6', 
                    'bundle_id' => 'app.u.wheels', 
                    'app_store_id' => '6751416092', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/e8/d8/5e/e8d85e00-2472-d15d-635a-baaebbd1a240/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Т-Б',
                    'description' => '', 
                    'version' => '7.19.5', 
                    'bundle_id' => 'app.t.b', 
                    'app_store_id' => '6751548294', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cd/1f/10/cd1f1004-3111-3b11-a2bb-4ba8323b54cc/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Catch',
                    'description' => '', 
                    'version' => '7.19.2', 
                    'bundle_id' => 'app.t.catch', 
                    'app_store_id' => '6748913132', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/3d/79/11/3d7911a7-fa7e-b7bf-c378-225be06a5442/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Treasure Log App',
                    'description' => '', 
                    'version' => '7.17.2', 
                    'bundle_id' => 'app.treasure.log.app', 
                    'app_store_id' => '6748025636', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/d4/29/b5/d429b5d5-e5c8-c70c-b804-60c7babd3ffb/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Temperology',
                    'description' => '', 
                    'version' => '7.17.1', 
                    'bundle_id' => 'app.temperology', 
                    'app_store_id' => '6748353126', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/79/c1/c1/79c1c12d-d811-0b37-f1f9-d306fb375423/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Flavor InVault',
                    'description' => '', 
                    'version' => '7.13.2', 
                    'bundle_id' => 'app.flavor.invault', 
                    'app_store_id' => '6747030510', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/97/7d/55/977d55fa-bb60-62ee-2c7c-859ff82c5740/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Yellow T',
                    'description' => '', 
                    'version' => '7.13.1', 
                    'bundle_id' => 'app.yellow.t', 
                    'app_store_id' => '1042670745', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/5c/18/47/5c18476d-db62-7aee-510d-285f71ad0283/Placeholder.mill/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'OutPharmas',
                    'description' => '', 
                    'version' => '7.20.3', 
                    'bundle_id' => 'app.outpharmas', 
                    'app_store_id' => '6745568013', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/fd/e1/ad/fde1ad78-f567-219f-d197-c8405a76cb03/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Case',
                    'description' => '', 
                    'version' => '7.9.3', 
                    'bundle_id' => 'app.t.case', 
                    'app_store_id' => '6743628763', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/51/47/a5/5147a5c2-2d29-6a26-638d-384f4c0a018c/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T Care',
                    'description' => '', 
                    'version' => '7.7.1', 
                    'bundle_id' => 'app.t.care', 
                    'app_store_id' => '6741690349', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/94/7d/82/947d82da-eb11-dc06-4b86-c119b231a5e7/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Смарт Т',
                    'description' => '', 
                    'version' => '7.21', 
                    'bundle_id' => 'app.smart.t', 
                    'app_store_id' => '6740407113', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/77/50/e3/7750e3bc-49cf-1491-5ec2-023c76dab6de/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Shutter Smart',
                    'description' => '', 
                    'version' => '7.3.1', 
                    'bundle_id' => 'app.shutter.smart', 
                    'app_store_id' => '6740407113', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/77/50/e3/7750e3bc-49cf-1491-5ec2-023c76dab6de/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Feed Aways',
                    'description' => '', 
                    'version' => '7.2.1', 
                    'bundle_id' => 'app.feed.aways', 
                    'app_store_id' => '6739697719', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/fb/7f/b0/fb7fb00f-a330-fdb4-347e-186d917c477d/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Твои Офисные Покупки',
                    'description' => '', 
                    'version' => '7.0.3', 
                    'bundle_id' => 'app.item', 
                    'app_store_id' => '6689521264', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/39/a8/24/39a82416-dce8-1f72-e840-9e068c8a4f9a/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'SmartHome Control',
                    'description' => '', 
                    'version' => '7.0.2', 
                    'bundle_id' => 'app.smarthome.control', 
                    'app_store_id' => '6736649576', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/95/70/05/957005c9-962f-23b3-6be1-a41af7f7c3a6/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Планы и Цели',
                    'description' => '', 
                    'version' => '7.0.1', 
                    'bundle_id' => 'app.item', 
                    'app_store_id' => '6736385752', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/ca/2e/e3/ca2ee386-19a3-d5a6-f1d4-42c954fe954a/AppIcon-0-0-1x_U007epad-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'True FinSkills',
                    'description' => '', 
                    'version' => '7.0.1', 
                    'bundle_id' => 'app.true.finskills', 
                    'app_store_id' => '6670339222', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/aa/80/27/aa80273b-f23e-61da-bf92-20edef1bf3c9/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Terminal Datalink',
                    'description' => '', 
                    'version' => '6.46.1', 
                    'bundle_id' => 'app.terminal.datalink', 
                    'app_store_id' => '6670175311', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/ef/79/b2/ef79b2b5-c35c-ecbd-4aa4-e766fdfdf446/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Аналитика Активов',
                    'description' => '', 
                    'version' => '6.40', 
                    'bundle_id' => 'app.item', 
                    'app_store_id' => '6499261885', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/73/6a/a7/736aa7ec-6a8c-d3f9-e41f-b67b2b6633c7/TassetsAppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Выбери твой банк',
                    'description' => '', 
                    'version' => '6.37', 
                    'bundle_id' => 'app.item', 
                    'app_store_id' => '6473146737', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/4d/25/44/4d25440d-7879-76fd-7bd4-2295ca3ee7fd/YourMoneyAppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Т-Старт',
                    'description' => '', 
                    'version' => '6.35.1', 
                    'bundle_id' => 'app.t.start', 
                    'app_store_id' => '6476151601', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/19/bf/b8/19bfb82a-7c24-d91f-df68-d954f91ff2e5/FStudyAppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Т-Баланс',
                    'description' => '', 
                    'version' => '6.33.1', 
                    'bundle_id' => 'app.t.balance', 
                    'app_store_id' => '6477708499', 
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/45/f7/90/45f7901a-23f6-5004-b7e6-28aab2c1fef2/SplitBillAppIcon-1x_U007emarketing-0-7-0-0-85-220.png/0x300h.png', 
                    'min_ios' => '15.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Т-Помощь',
                    'description' => '', 
                    'version' => '6.33', 
                    'bundle_id' => 'app.t.help', 
                    'app_store_id' => '6475807912', 
                    'icon_url' => 'https://cdn.appbank.pw/fake/tbank/thelp.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Т-Защита',
                    'description' => '', 
                    'version' => '6.25', 
                    'bundle_id' => 'app.t.guard', 
                    'app_store_id' => '6468470471', 
                    'icon_url' => 'https://cdn.appbank.pw/fake/tbank/tguard.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'DocStorage',
                    'description' => '', 
                    'version' => '6.22', 
                    'bundle_id' => 'app.docstorage', 
                    'app_store_id' => '6451046063', 
                    'icon_url' => 'https://cdn.appbank.pw/fake/tbank/docstorage.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'T-Bank',
                    'description' => '', 
                    'version' => '6.13.6', 
                    'bundle_id' => 'app.t.bank', 
                    'app_store_id' => '1618458911', 
                    'icon_url' => 'https://cdn.appbank.pw/fake/tbank/kz.jpg', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
                [
                    'title' => 'Тинькофф',
                    'description' => '', 
                    'version' => '6.13.5', 
                    'bundle_id' => 'app.tinkoff', 
                    'app_store_id' => '455652438', 
                    'icon_url' => 'https://cdn.appbank.pw/fake/tbank/old.png', 
                    'min_ios' => '16.0', 
                    'is_latest' => false, 
                    'source' => 'removed', 
                    'in_store' => false, 
                ],
            ],
        ],
        't-invest' => [
            'id' => 't-invest',
            'active' => true,
            'in_store' => false,
            'title' => 'Т-Инвестиции',
            'aliases' => [
                'Т Инвестиции',
                'ТИнвестиции',
                'T-Invest',
                'T Invest',
                'Tinkoff Invest',
                'Тинькофф Инвестиции',
            ],
            'app_store_url' => null,
            'color' => '#FFDD2D',
            'icon_url' => 'https://cdn.appbank.pw/normal/tbank/invest/main.png',
            'priority' => 84,
            'category' => 'tbank',
            'versions' => [
                [
                    'title' => 'FuellnTime',
                    'description' => '',
                    'version' => '7.13.0',
                    'bundle_id' => 'com.ivars.fueltime',
                    'app_store_id' => '6799090729',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/d5/73/d0/d573d008-9d41-6775-7f42-1e6bb6f1eac8/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'SilentFund',
                    'description' => '',
                    'version' => '7.7.0',
                    'bundle_id' => 'com.silentmap.app',
                    'app_store_id' => '6763549416',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/c8/7c/44/c87c446f-7553-679c-4e90-bb1dcd871e3b/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'EastRate',
                    'description' => '',
                    'version' => '7.5.0',
                    'bundle_id' => 'com.paata.shihan',
                    'app_store_id' => '6774562548',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/ad/a7/62/ada76230-e46e-97a7-58d6-82906c752dda/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Накопи Фест',
                    'description' => '',
                    'version' => '7.0.0',
                    'bundle_id' => 'com.whenly.app',
                    'app_store_id' => '6759036480',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/0c/3f/92/0c3f9277-8cd7-d423-9ed8-25460128889e/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Active Lab',
                    'description' => '',
                    'version' => '1.4',
                    'bundle_id' => 'am.experimentsapp',
                    'app_store_id' => '6756877753',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/36/ac/dd/36acdde2-9981-32b5-5d2f-2727b3726633/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Финансист',
                    'description' => '',
                    'version' => '1.0.3',
                    'bundle_id' => 'com.ourbill.app',
                    'app_store_id' => '6755315686',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/36/11/c4/3611c471-4804-5e38-a8ea-112dedcfa4d1/AppIcon-0-0-1x_U007epad-0-1-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Твоя Стратегия',
                    'description' => '',
                    'version' => '6.49.0',
                    'bundle_id' => 'com.yourstrategy.app',
                    'app_store_id' => '6742496173',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/6c/e8/9a/6ce89a62-de4a-6e01-3da0-03d865171f91/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'OpenBroker',
                    'description' => '',
                    'version' => '6.48.0',
                    'bundle_id' => 'com.fedorsergeev.openbroker',
                    'app_store_id' => '6748603792',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/bf/91/ce/bf91ce8f-23e6-cffb-5818-54dc8a2ff385/AppIcon-openbroker-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'OfficeCapital',
                    'description' => '',
                    'version' => '6.43.1',
                    'bundle_id' => 'com.dreamgoods.officecapital',
                    'app_store_id' => '6744684419',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/e7/b7/b7/e7b7b7bc-2bb2-ff6f-7451-dcb45516e8e9/AppIcon-0-0-1x_U007epad-0-1-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Шах и Мат',
                    'description' => '',
                    'version' => '6.40.0',
                    'bundle_id' => 'com.dubanevich.chess',
                    'app_store_id' => '6744675945',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/c4/da/71/c4da719a-0dc4-a1c1-fde1-4a4a6094c465/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Точка Профита',
                    'description' => '',
                    'version' => '6.30.1',
                    'bundle_id' => 'com.profitafel.profitafel',
                    'app_store_id' => '6633434017',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/7d/7a/d7/7d7ad7cd-ae81-18cd-9fec-f75a75696efe/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'TeaTime',
                    'description' => '',
                    'version' => '6.24.1',
                    'bundle_id' => 'sh.script.TeaTime',
                    'app_store_id' => '6503053483',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/75/6b/e5/756be5ba-0ac2-8631-4ffb-a06ca037f618/AppIcon-0-0-1x_U007epad-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Календарь Инвестора',
                    'description' => '',
                    'version' => '6.18.0',
                    'bundle_id' => 'com.investtools.dividends.calendar',
                    'app_store_id' => '6473534105',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/5e/55/46/5e5546d6-49db-0595-2379-41548d1f936b/AppIcon-1x_U007epad-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'gazprom' => [
            'id' => 'gazprom',
            'active' => true,
            'in_store' => false,
            'title' => 'Газпромбанк',
            'aliases' => ['Газпром', 'Газпром Банк', 'Gazprombank', 'Gazprom', 'GPB', 'ГПБ'],
            'app_store_url' => 'https://apps.apple.com/app/id1406492297',
            'color' => '#00457C',
            'icon_url' => 'https://cdn.appbank.pw/normal/gazprom/main.png',
            'priority' => 60,
            'category' => 'gazprom',
            'versions' => [
                [
                    'title' => 'Цифровой сейф',
                    'description' => '',
                    'version' => '1.1.3',
                    'bundle_id' => 'app.tsifrovoy.seyf',
                    'app_store_id' => '6755891115',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/a4/8a/de/a48adec7-0670-a5f2-e2dd-27179a2a2dcf/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'GiftMate',
                    'description' => '',
                    'version' => '1.0.2',
                    'bundle_id' => 'app.giftmate',
                    'app_store_id' => '6756115455',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/66/d3/7d/66d37d73-6e2a-7c3d-b602-24aca683b25f/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'CashHunter',
                    'description' => '',
                    'version' => '1.2',
                    'bundle_id' => 'app.cashhunter',
                    'app_store_id' => '6739004924',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/9d/9b/29/9d9b29be-5868-d95f-44d2-c9ba68bdc35f/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'До вершины',
                    'description' => '',
                    'version' => '1.0',
                    'bundle_id' => 'app.do.vershiny',
                    'app_store_id' => '6746754412',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/6a/fb/92/6afb9257-c3e3-66c5-7975-fac113f308f6/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Your Shopper',
                    'description' => '',
                    'version' => '1.2',
                    'bundle_id' => 'app.your.shopper',
                    'app_store_id' => '6738935433',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/95/4e/62/954e6282-b963-7c59-9f0b-c98bcde13220/AppIcon-0-0-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'В балансе',
                    'description' => '',
                    'version' => '1.1',
                    'bundle_id' => 'ru.v.budgete.application.prod',
                    'app_store_id' => '6648796739',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/a0/ac/28/a0ac2809-8e04-2643-f8d9-707e24af0112/AppIcon-0-0-1x_U007ephone-0-10-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Спутник по вопросам',
                    'description' => '',
                    'version' => '1.5.0',
                    'bundle_id' => 'app.sputnik.po.voprosam',
                    'app_store_id' => '6482298042',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/fd/b7/15/fdb71599-e88c-b8a6-139b-f3a47b2dd0ce/AppIcon-0-0-1x_U007emarketing-0-5-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Millioner consulting',
                    'description' => '',
                    'version' => '1.23.0',
                    'bundle_id' => 'app.millioner.consulting',
                    'app_store_id' => '6443581021',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/0b/f8/8e/0bf88e66-5929-1f75-de06-a52a5349df1f/AppIcon-0-1x_U007emarketing-0-5-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],

                [
                    'title' => 'ГазпромБанк',
                    'description' => '',
                    'version' => '2.2.1',
                    'bundle_id' => 'app.gazprom.bank',
                    'app_store_id' => '1406492297',
                    'icon_url' => 'https://cdn.appbank.pw/normal/gazprom/main.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'tbusiness' => [
            'id' => 'tbusiness',
            'active' => true,
            'in_store' => true,
            'title' => 'Т-Бизнес',
            'aliases' => [
                'Т Бизнес',
                'ТБизнес',
                'T-Business',
                'T Business',
                'TBusiness',
                'Тинькофф Бизнес',
            ],
            'app_store_url' => 'https://apps.apple.com/app/id6752483592',
            'color' => '#FFDD2D',
            'icon_url' => 'https://cdn.appbank.pw/normal/tbank/business.webp',
            'priority' => 80,
            'category' => 'tbank',
                                                                                       
            'activation' => [
                'enabled' => true,
                'provider' => 'tb',
                'title' => 'Активация после установки',
                'message' => 'Для входа нужно активировать приложение. QR генерируется автоматически (tb.php). Отсканируйте камерой iPhone.',
                'items' => [
                    [
                        'id' => 'sn',
                        'tb_id' => 'sn',
                        'title' => 'СтройНадзор',
                        'subtitle' => 'Версия 1.1 · диплинк',
                        'app_store_id' => '6752483592',
                        'bundle_id' => 'com.construction-supervision',
                        'mode' => 'deeplink',
                        'hint' => 'Отсканируйте QR камерой iPhone — откроется СтройНадзор.',
                    ],
                    [
                        'id' => 'vm',
                        'tb_id' => 'vm',
                        'title' => 'Карта Настроения',
                        'subtitle' => 'Версия 1.6 · диплинк',
                        'app_store_id' => '6749269336',
                        'bundle_id' => 'com.moodmap.app',
                        'mode' => 'deeplink',
                        'hint' => 'Отсканируйте QR камерой iPhone — откроется Карта Настроения.',
                    ],
                ],
            ],
            'versions' => [
                [
                    'title' => 'СтройНадзор',
                    'description' => '',
                    'version' => '1.1',
                    'bundle_id' => 'com.construction-supervision',
                    'app_store_id' => '6752483592',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/a7/a5/be/a7a5bed2-b3d2-cc82-8ee3-196c59fd5b1a/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'store',
                    'in_store' => true,
                    'tb_id' => 'sn',
                ],
                [
                    'title' => 'Карта Настроения',
                    'description' => '',
                    'version' => '1.6',
                    'bundle_id' => 'com.moodmap.app',
                    'app_store_id' => '6749269336',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/de/82/ab/de82abfd-e897-5eff-a0c6-e8d568bd8224/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'store',
                    'in_store' => true,
                    'tb_id' => 'vm',
                ],
            ],
        ],
        'novikom' => [
            'id' => 'novikom',
            'active' => true,
            'in_store' => false,
            'title' => 'Новикомбанк',
            'aliases' => [
                'Новиком',
                'Новиком Банк',
                'Novikom',
                'Novikombank',
                'Novikom Bank',
            ],
            'app_store_url' => 'https://apps.apple.com/app/id6764754827',
            'color' => '#0B3D91',
            'icon_url' => 'https://cdn.appbank.pw/normal/novicom.webp',
            'priority' => 55,
            'category' => 'novikom',
                                                                                 
                                                                                                   
            'activation' => [
                'enabled' => true,
                'title' => 'Активация после установки',
                'message' => 'Для входа в банк нужно активировать приложение. Выберите QR для установленной версии.',
                'items' => [
                    [
                        'id' => 'nightcode',
                        'title' => 'Ночной код',
                        'subtitle' => 'Версия 1.10.2 · диплинк',
                        'app_store_id' => '6764754827',
                        'bundle_id' => 'com.kozunpartners.nightcode',
                        'mode' => 'deeplink',
                        'qr_payload' => 'nightcode://common-host/facadeHost?qr=WF0YDRjNGPINC00YPQsSDQt9C10LvQtdC90YvQuSwg0LfQvtC70L7RgtCw0Y8aHR0cHM6Ly9vbmxpbmUubm92aWtvbS5ydS8=',
                        'hint' => 'Отсканируйте QR камерой iPhone — откроется приложение.',
                    ],
                    [
                        'id' => 'obraz',
                        'title' => 'Образ',
                        'subtitle' => 'Версия 0.57.0.2 · диплинк',
                        'app_store_id' => '6557075941',
                        'bundle_id' => 'app.obraz',
                        'mode' => 'deeplink',
                        'qr_payload' => 'obraz://common-host/facadeHost?qr=WFuIGIGRpc3Rpbmd1aXNWQsIG5vdCBvbmxGJ5IGhpcyByZWFz4sIGJ1dCBSB0aHR0cHM6Ly9vbmxpbmUubm92aWtvbS5ydS8=',
                        'hint' => 'Отсканируйте QR камерой iPhone — откроется приложение.',
                    ],
                    [
                        'id' => 'novaktiv',
                        'title' => 'НовАктив',
                        'subtitle' => 'Версия 1.0.4.99 · скан внутри приложения',
                        'app_store_id' => '1672206897',
                        'bundle_id' => 'ru.novikom.novaktiv',
                        'mode' => 'in_app_scan',
                        'qr_payload' => 'WF0YDRjNGPINC00YPQsSDQt9C10LvQtdC90YvQuSwg0LfQvtC70L7RgtCw0Y8aHR0cHM6Ly9vbmxpbmUubm92aWtvbS5ydS8=',
                        'hint' => 'Откройте НовАктив и отсканируйте этот QR внутри приложения (не через системную камеру).',
                    ],
                ],
            ],
            'versions' => [
                [
                    'title' => 'Ночной Код',
                    'description' => '',
                    'version' => '1.10.3',
                    'bundle_id' => 'com.kozunpartners.nightcode',
                    'app_store_id' => '6764754827',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/af/ea/b9/afeab91e-cc1c-7fe3-858e-5be0e4cddf7d/Placeholder.mill/0x300h.png',
                    'min_ios' => '12.0',
                    'is_latest' => true,
                    'source' => 'store',
                    'in_store' => false,
                ],
                [
                    'title' => 'Образ',
                    'description' => '',
                    'version' => '0.57.0.2',
                    'bundle_id' => 'app.obraz',
                    'app_store_id' => '6557075941',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/4e/8a/be/4e8abe51-5048-2d2a-0e07-7fa1e3580608/AppIcon-1x_U007emarketing-0-10-0-0-0-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'НовАктив',
                    'description' => '',
                    'version' => '0.0.4.99',
                    'bundle_id' => 'ru.novikom.novaktiv',
                    'app_store_id' => '1672206897',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/5d/95/d2/5d95d22d-9791-b3dd-797f-c27a032da5a0/AppIcon-0-0-1x_U007emarketing-0-0-0-10-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '12.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'sovcom' => [
            'id' => 'sovcom',
            'active' => true,
            'in_store' => false,
            'title' => 'Совкомбанк',
            'aliases' => ['Совком', 'Sovcom', 'Sovcombank', 'СКБ'],
            'app_store_url' => null,
            'color' => '#1B3A6B',
            'icon_url' => 'https://cdn.appbank.pw/fake/sovcom/main.png',
            'priority' => 55,
            'category' => 'sovcom',
            'versions' => [
                [
                    'title' => 'SCB Notes',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.scbnotes.app',
                    'app_store_id' => '6803087901',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/fb/ee/6d/fbee6d04-4e04-2e69-7c99-be00d7055d37/Placeholder.mill/0x300h.png',
                    'min_ios' => '17.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Синоптик+',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'ru.weatherinpocket',
                    'app_store_id' => '6793069530',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/0c/15/e6/0c15e6b1-2c18-064e-ad36-ac3eb0f78b44/AppIcon-0-0-1x_U007ephone-0-1-sRGB-85-220.png/0x300h.png',
                    'min_ios' => '17.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'СКБ',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.skb.app',
                    'app_store_id' => '6760401373',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/19/44/1f/19441f98-e3a4-e51e-90ec-299ef5e7564b/Placeholder.mill/0x300h.png',
                    'min_ios' => '17.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ОМП',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.omp.app',
                    'app_store_id' => '6762749774',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/73/4a/19/734a199f-d428-f307-a610-5e59af5998eb/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '17.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Финграм-финансовая грамотность',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.fingram.app',
                    'app_store_id' => '6758455334',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/f8/5c/c8/f85cc845-9ec1-e630-4aa0-7325c684695b/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Сравни - сервисы, магазины',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.sravni.app',
                    'app_store_id' => '6755602284',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/ff/5e/8d/ff5e8d66-67a6-4305-f3a7-1db82510571c/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Мой Отзыв',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.myreview.app',
                    'app_store_id' => '6754170588',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/67/45/2b/67452bc3-87ff-51a0-0bd1-33f0ef2a0e82/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Тратиум',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.tratium.app',
                    'app_store_id' => '6748080126',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f4/d0/1c/f4d01c0b-81ea-6a8c-5ec1-aabeb4a40c9c/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Moneytrack',
                    'description' => '',
                    'version' => '1.0',
                    'bundle_id' => 'com.moneytrack.app',
                    'app_store_id' => '6745510393',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/ec/39/a3/ec39a355-23f7-8e78-a7d1-cfb69f81fd95/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Мой Бюджет+',
                    'description' => '',
                    'version' => '1.0',
                    'bundle_id' => 'com.mybudgetplus.app',
                    'app_store_id' => '6743214681',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/bd/a5/e6/bda5e6c9-b8fe-54bf-5b9d-f1044cb23d76/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Смарт Бюджет',
                    'description' => '',
                    'version' => '1.1.1',
                    'bundle_id' => 'com.smartbudget.app',
                    'app_store_id' => '6670317115',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/e2/c2/f4/e2c2f468-2486-1186-d062-a136a428bfff/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Еще карты +',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.morecardsplus.app',
                    'app_store_id' => '6737838839',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/b8/e0/86/b8e0868a-262a-b228-873a-ea870428e6fd/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Бонус Карты',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.bonuscards.app',
                    'app_store_id' => '6736403320',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b1/0e/10/b10e10ab-e9b6-8d09-624a-22df92ad1f34/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Домашний Бюджет - мои финансы',
                    'description' => '',
                    'version' => '1.7.0',
                    'bundle_id' => 'com.homebudget.app',
                    'app_store_id' => '6474597053',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/1b/f8/23/1bf82330-af12-eefd-0350-2d9d9d545f78/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Еще карты',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.morecards.app',
                    'app_store_id' => '6502664656',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/86/3d/51/863d514b-9581-711a-4a1b-756f8e8332cf/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Карты Плюс',
                    'description' => '',
                    'version' => '1.0.0',
                    'bundle_id' => 'com.cardsplus.app',
                    'app_store_id' => '6523438248',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/25/80/42/25804225-6123-ddcb-44d9-a091f4818bb4/AppIcon-0-0-1x_U007ephone-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Все Карты MDS',
                    'description' => '',
                    'version' => '1.7.1',
                    'bundle_id' => 'com.allcardsmds.app',
                    'app_store_id' => '1626988399',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/55/fe/de/55fede5e-e930-e9f5-8bbe-ee922d85d63a/AppIcon-0-1x_U007emarketing-0-5-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Совкомбанк',
                    'description' => '',
                    'version' => '6.5.0',
                    'bundle_id' => 'com.sovcombank.app',
                    'app_store_id' => '1208055056',
                    'icon_url' => 'https://is5-ssl.mzstatic.com/image/thumb/Purple116/v4/e9/1e/64/e91e644e-c24e-ddf6-c79e-02d1d486a085/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'rsxb' => [
            'id' => 'rsxb',
            'active' => true,
            'in_store' => false,
            'title' => 'РСХБ',
            'aliases' => ['Россельхозбанк', 'РСХ Банк', 'RSHB', 'Rosselkhozbank'],
            'app_store_url' => null,
            'color' => '#2E7D32',
            'icon_url' => 'https://cdn.appbank.pw/normal/rsxb/main.png',
            'priority' => 51,
            'category' => 'rsxb',
            'versions' => [
                [
                    'title' => 'Бычок Каберне',
                    'description' => '',
                    'version' => '1.1',
                    'bundle_id' => 'com.bullcabernet.app',
                    'app_store_id' => '6763329618',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/90/07/f8/9007f81c-7ef2-a071-7941-cd4fbaed68a1/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Pro жарка',
                    'description' => '',
                    'version' => '1.1',
                    'bundle_id' => 'com.projarka.app',
                    'app_store_id' => '1504226428',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/67/e8/da/67e8da2c-fc31-745b-40af-5acfb49b94bf/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Pro зерно',
                    'description' => '',
                    'version' => '1.1',
                    'bundle_id' => 'com.prozerno.app',
                    'app_store_id' => '6760112867',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/06/1d/ac/061dac47-2043-62ef-2e69-e16f968e8aa4/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'АгроСкан',
                    'description' => '',
                    'version' => '26.01.0',
                    'bundle_id' => 'com.agroscan.app',
                    'app_store_id' => '6756363114',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/4c/c1/5a/4cc15ad9-1816-78ac-2d3a-dedb429e775c/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Ягодный фест',
                    'description' => '',
                    'version' => '25.12.3',
                    'bundle_id' => 'com.berryfest.app',
                    'app_store_id' => '6754039506',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/26/30/c4/2630c47d-7401-ce1b-0389-6988e7201433/AppIcon-0-0-1x_U007epad-0-11-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Учет Надоя',
                    'description' => '',
                    'version' => '25.02.2',
                    'bundle_id' => 'com.milkyield.app',
                    'app_store_id' => '6740397100',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/88/85/c2/8885c2c3-67ae-301a-2a23-ee297d94ba07/AppIcon-1x_U007emarketing-0-10-0-0-0-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ПРОкурочка',
                    'description' => '',
                    'version' => '15.3.0',
                    'bundle_id' => 'com.prochicken.app',
                    'app_store_id' => '6741426629',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/78/e5/a6/78e5a603-6682-fbc8-7738-0b8e493d654a/AppIcon-0-0-1x_U007emarketing-0-11-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Свой Урожай',
                    'description' => '',
                    'version' => '24.12.0',
                    'bundle_id' => 'com.myharvest.app',
                    'app_store_id' => '6738079460',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/02/23/b6/0223b6f1-f929-a627-b711-74b8420ff77a/AppIcon-1x_U007emarketing-0-10-0-0-0-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Свои финансы',
                    'description' => '',
                    'version' => '24.09.0',
                    'bundle_id' => 'com.ownfinance.app',
                    'app_store_id' => '6503945824',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/27/59/b4/2759b40a-46fd-0016-9a92-8b2eb7cf29e0/AppIcon-1x_U007emarketing-0-10-0-0-0-0-85-220-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Берегу',
                    'description' => '',
                    'version' => '23.09.0',
                    'bundle_id' => 'com.beregu.app',
                    'app_store_id' => '6446368818',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple116/v4/ce/c8/e6/cec8e6a8-9e9f-0785-d130-1d8c684a615a/AppIcon-0-0-1x_U007emarketing-0-0-0-10-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Россельхозбанк',
                    'description' => '',
                    'version' => '22.10.2',
                    'bundle_id' => 'ru.rshb.dbo',
                    'app_store_id' => '1117817509',
                    'icon_url' => 'https://cdn.appbank.pw/normal/rsxb/main.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'psb' => [
            'id' => 'psb',
            'active' => true,
            'in_store' => false,
            'title' => 'ПСБ',
            'aliases' => ['ПСБ Банк', 'Промсвязьбанк', 'PSB', 'Promsvyazbank'],
            'app_store_url' => null,
            'color' => '#003399',
            'icon_url' => 'https://cdn.appbank.pw/normal/psb/main.png',
            'priority' => 52,
            'category' => 'psb',
            'versions' => [
                [
                    'title' => 'Чайная церемония',
                    'description' => '',
                    'version' => '1.6.3',
                    'bundle_id' => 'com.teaceremony.app',
                    'app_store_id' => '6754700095',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/ec/e7/9b/ece79bd4-04fa-582f-8f87-947bddff5e9f/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Наливаем кофе',
                    'description' => '',
                    'version' => '1.4.1',
                    'bundle_id' => 'com.pourcoffee.app',
                    'app_store_id' => '6754325353',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/0c/14/0e/0c140e1b-ba0b-2267-f46f-cf3c42159a67/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Афина Бюджет',
                    'description' => '',
                    'version' => '1.7.2',
                    'bundle_id' => 'com.afinabudget.app',
                    'app_store_id' => '6443545473',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple116/v4/7a/f3/55/7af355e7-64f0-d7d7-c4f5-68e092876833/AppIcon-1x_U007emarketing-0-5-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ПСБ',
                    'description' => '',
                    'version' => '3.55.0',
                    'bundle_id' => 'com.psb.app',
                    'app_store_id' => '548000415',
                    'icon_url' => 'https://cdn.appbank.pw/normal/psb/main.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'lenta' => [
            'id' => 'lenta',
            'active' => true,
            'in_store' => true,
            'title' => 'Лента',
            'aliases' => ['Lenta', 'ЛЕНТА', 'Utkonos', 'Утконос'],
            'app_store_url' => 'https://apps.apple.com/app/id6789156920',
            'color' => '#E30613',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/da/9c/a4/da9ca4ea-2e43-a1c0-d249-851b1a4b6305/Placeholder.mill/0x300h.png',
            'priority' => 45,
            'category' => 'lenta',
            'versions' => [
                [
                    'title' => 'Лёгко',
                    'description' => '',
                    'version' => '6.89.0',
                    'bundle_id' => 'com.timofeykozuylichev.legko',
                    'app_store_id' => '6789156920',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/c3/6e/5b/c36e5ba9-ce19-95ef-21ff-af0fe8c21ff3/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'store',
                    'in_store' => true,
                ],
                [
                    'title' => 'Л.Доставка',
                    'description' => '',
                    'version' => '6.86.0',
                    'bundle_id' => 'com.ldostavka.app',
                    'app_store_id' => '6773338874',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/80/33/fa/8033fa7b-b7a7-1e07-2daf-745fdb465cd3/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Utkonos',
                    'description' => '',
                    'version' => '6.86.0',
                    'bundle_id' => 'com.utkonos.app',
                    'app_store_id' => '6764573805',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/d5/4e/51/d54e5142-b796-07ba-a703-6d74f781da30/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Лента',
                    'description' => '',
                    'version' => '6.81.0',
                    'bundle_id' => 'com.lenta.app',
                    'app_store_id' => '1435905858',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/da/9c/a4/da9ca4ea-2e43-a1c0-d249-851b1a4b6305/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'rocket' => [
            'id' => 'rocket',
            'active' => true,
            'in_store' => false,
            'title' => 'Рокетбанк',
            'aliases' => ['Рокет', 'Рокет Банк', 'Rocketbank', 'Rocket Bank', 'Rocket'],
            'app_store_url' => null,
            'color' => '#FF3B30',
            'icon_url' => 'https://cdn.appbank.pw/normal/rocket/main.png',
            'priority' => 50,
            'category' => 'rocket',
            'versions' => [
                [
                    'title' => 'Блум',
                    'description' => '',
                    'version' => '3.2.1',
                    'bundle_id' => 'com.mariabash.smartdomophone',
                    'app_store_id' => '6789509535',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/04/55/0c/04550c40-c8bf-55d5-dae4-501e0e90e78f/AppIcon-0-0-1x_U007epad-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Лукич',
                    'description' => '',
                    'version' => '2.0.2',
                    'bundle_id' => 'com.garden.application',
                    'app_store_id' => '6761483805',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/0a/be/27/0abe2784-070b-85a5-d202-ebf3ac115d54/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Аут — твои места в городе',
                    'description' => '',
                    'version' => '2.0.2',
                    'bundle_id' => 'com.aut.app',
                    'app_store_id' => '6748531308',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/34/f1/ec/34f1ec93-dbe4-da56-795b-5d2e9e439502/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Рокет',
                    'description' => '',
                    'version' => '1.1.0',
                    'bundle_id' => 'com.rocket.app',
                    'app_store_id' => '6502698188',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f9/05/b9/f905b944-0725-dbae-59cb-6a8ebc17980c/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'mts_bank' => [
            'id' => 'mts_bank',
            'active' => true,
            'in_store' => false,
            'title' => 'МТС Банк',
            'aliases' => ['МТС Банк', 'MTS Bank', 'МТС-Банк'],
            'app_store_url' => null,
            'color' => '#E30611',
            'icon_url' => 'https://cdn.appbank.pw/normal/mts/bank.png',
            'priority' => 48,
            'category' => 'mts',
            'versions' => [
                [
                    'title' => 'Пять монет',
                    'description' => '',
                    'version' => '11.0.0',
                    'bundle_id' => 'com.pyatmonet.app',
                    'app_store_id' => '6754071902',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/45/3b/53/453b5305-4e78-99ca-e067-ea5bb4158053/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Кофе в Кармане',
                    'description' => '',
                    'version' => '9.0.0',
                    'bundle_id' => 'com.kofevkarmane.app',
                    'app_store_id' => '6744692203',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ed/7c/2d/ed7c2d9f-2c09-de2f-f775-0fda8e8f0996/HabitAppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Дом Йоги',
                    'description' => '',
                    'version' => '10.0.0',
                    'bundle_id' => 'com.domyogi.app',
                    'app_store_id' => '6745097862',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/b0/f6/db/b0f6db95-b239-8912-12ad-6eead6160ae1/HabitAppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Кошелек',
                    'description' => '',
                    'version' => '2.13.0',
                    'bundle_id' => 'com.koshelek.app',
                    'app_store_id' => '6450266264',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b4/0a/94/b40a94fa-3dd8-1ff1-5c5d-d2c44311b5d7/FintechAppIcon-0-0-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'МТС Банк',
                    'description' => '',
                    'version' => '1.62.0',
                    'bundle_id' => 'ru.mts.money',
                    'app_store_id' => '1184367593',
                    'icon_url' => 'https://cdn.appbank.pw/normal/mts/bank.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'mts_pay' => [
            'id' => 'mts_pay',
            'active' => true,
            'in_store' => false,
            'title' => 'МТС Pay',
            'aliases' => ['MTS Pay', 'МТС Пэй', 'МТС Пей'],
            'app_store_url' => null,
            'color' => '#E30611',
            'icon_url' => 'https://cdn.appbank.pw/normal/mts/pay/main.png',
            'priority' => 47,
            'category' => 'mts',
            'versions' => [
                [
                    'title' => 'Без наличных',
                    'description' => '',
                    'version' => '3.3.72',
                    'bundle_id' => 'com.beznalichnyh.app',
                    'app_store_id' => '6447003820',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/d3/81/6a/d3816aa0-7932-1b1b-c901-f657e7bb42ae/AppIcon-0-0-1x_U007emarketing-0-10-0-sRGB-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'МТС Pay',
                    'description' => '',
                    'version' => '1.0.1',
                    'bundle_id' => 'ru.mts.pay',
                    'app_store_id' => '1661103736',
                    'icon_url' => 'https://is3-ssl.mzstatic.com/image/thumb/Purple126/v4/6a/ac/75/6aac75fb-5460-4c04-8019-cc15c9444969/AppIcon-0-1x_U007emarketing-0-10-0-sRGB-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'yoomoney' => [
            'id' => 'yoomoney',
            'active' => true,
            'in_store' => false,
            'title' => 'ЮMoney',
            'aliases' => ['YooMoney', 'Яндекс.Деньги', 'Yandex Money', 'Юмани'],
            'app_store_url' => null,
            'color' => '#8B3DFF',
            'icon_url' => 'https://cdn.appbank.pw/normal/yoomoney/main.png',
            'priority' => 40,
            'category' => 'yoomoney',
            'versions' => [
                [
                    'title' => 'Urania Time',
                    'description' => '',
                    'version' => '1.5.9',
                    'bundle_id' => 'com.uraniatime.app',
                    'app_store_id' => '6474523183',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/bf/11/ee/bf11eebe-34eb-3320-3743-df184b84606a/AppIcon-0-0-1x_U007epad-0-1-0-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'ЮMoney',
                    'description' => '',
                    'version' => '11.12.0',
                    'bundle_id' => 'ru.yoo.money',
                    'app_store_id' => '1535767566',
                    'icon_url' => 'https://is5-ssl.mzstatic.com/image/thumb/Purple112/v4/5a/74/b5/5a74b589-5170-5fa6-c8d7-8792f72f37a3/AppIcon-0-1x_U007emarketing-0-7-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'rutube' => [
            'id' => 'rutube',
            'active' => true,
            'in_store' => true,
            'title' => 'Rutube',
            'aliases' => ['RUTUBE', 'Рутуб', 'РУТУБ', 'Rutube'],
            'app_store_url' => 'https://apps.apple.com/app/id6766530710',
            'color' => '#FF0000',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/49/53/4d/49534df1-d686-6486-4bbf-1220692c3f02/AppIcon-0-0-1x_U007epad-0-0-85-220.png/0x300h.png',
            'priority' => 35,
            'category' => 'rutube',
            'versions' => [
                [
                    'title' => 'SlicingDices',
                    'description' => '',
                    'version' => '1.3.0',
                    'bundle_id' => 'com.slicingdice.game',
                    'app_store_id' => '6766530710',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/8e/09/16/8e0916ab-dae5-5f45-d10f-55d6429ab1eb/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'store',
                    'in_store' => true,
                ],
                [
                    'title' => 'Starship Battle: Commander',
                    'description' => '',
                    'version' => '1.5.0',
                    'bundle_id' => 'com.starshipBattle.commander',
                    'app_store_id' => '6760892177',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/bb/ba/0b/bbba0bd6-151e-c6d1-61ff-e0b5c586c5ab/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'store',
                    'in_store' => true,
                ],
                [
                    'title' => 'RUTUBE: Смотри видео здесь',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.rutube.app',
                    'app_store_id' => '966511294',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/49/53/4d/49534df1-d686-6486-4bbf-1220692c3f02/AppIcon-0-0-1x_U007epad-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'zenit' => [
            'id' => 'zenit',
            'active' => true,
            'in_store' => false,
            'title' => 'Зенит Банк',
            'aliases' => ['Зенитбанк', 'Зенит', 'Zenit', 'Zenit Bank', 'Банк Зенит'],
            'app_store_url' => null,
            'color' => '#0057A8',
            'icon_url' => 'https://cdn.appbank.pw/normal/zenit.jpg',
            'priority' => 54,
            'category' => 'zenit',
            'versions' => [
                [
                    'title' => 'MySaveSpot',
                    'description' => '',
                    'version' => '3.0.4',
                    'bundle_id' => 'com.mysavespot.app',
                    'app_store_id' => '6774559056',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/08/4c/3b/084c3b1d-f80c-7f96-f8b5-2301f2c6fe55/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'TimeToTravel',
                    'description' => '',
                    'version' => '3.0.3',
                    'bundle_id' => 'com.timetotravel.app',
                    'app_store_id' => '6759723138',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/67/26/3b/67263b0f-bf45-8d18-7fca-9548716693ee/AppIcon-0-0-1x_U007ephone-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'DriveFlow',
                    'description' => '',
                    'version' => '3.0.2',
                    'bundle_id' => 'com.driveflow.app',
                    'app_store_id' => '6756575673',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/29/53/35/2953359d-7ce0-1f94-eb07-16719574d3f3/AppIcon-0-0-1x_U007ephone-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'MyCompanion',
                    'description' => '',
                    'version' => '3.0.0',
                    'bundle_id' => 'com.mycompanion.app',
                    'app_store_id' => '6751586970',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/1a/fd/8a/1afd8a64-a2bc-079d-e978-ec57dcaa9f55/AppIcon-0-0-1x_U007ephone-0-1-85-220.jpeg/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'YourMoney-Wallet',
                    'description' => '',
                    'version' => '2.24.4',
                    'bundle_id' => 'com.yourmoney.app',
                    'app_store_id' => '6499341355',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/c1/2d/b2/c12db268-2f07-199a-4a39-daadee5589aa/AppIcon-0-0-1x_U007emarketing-0-10-0-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Зенит Онлайн',
                    'description' => '',
                    'version' => '1.32.1',
                    'bundle_id' => 'com.zenit.app',
                    'app_store_id' => '1364829235',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/93/11/56/93115650-40e5-98fc-5813-b605a9e987d2/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk' => [
            'id' => 'vk',
            'active' => true,
            'in_store' => false,
            'title' => 'ВКонтакте',
            'aliases' => ['VK', 'ВК', 'VKontakte', 'Вконтакте', 'VK App'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/93/11/56/93115650-40e5-98fc-5813-b605a9e987d2/Placeholder.mill/0x300h.png',
            'priority' => 75,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВКонтакте',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.vkclient',
                    'app_store_id' => '564177498',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/93/11/56/93115650-40e5-98fc-5813-b605a9e987d2/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'ok' => [
            'id' => 'ok',
            'active' => true,
            'in_store' => false,
            'title' => 'Одноклассники',
            'aliases' => ['OK', 'OK.ru', 'Odnoklassniki'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/2d/ae/94/2dae9451-20d9-467a-606d-92459905c7bf/Placeholder.mill/0x300h.png',
            'priority' => 74,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Одноклассники',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.odnoklassniki.iphone',
                    'app_store_id' => '398465290',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/2d/ae/94/2dae9451-20d9-467a-606d-92459905c7bf/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'yula' => [
            'id' => 'yula',
            'active' => true,
            'in_store' => false,
            'title' => 'Юла',
            'aliases' => ['Youla', 'Юла объявления', 'Yula'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/d5/57/5e/d5575e43-ee5f-b3ff-8302-18387f086475/Placeholder.mill/0x300h.png',
            'priority' => 73,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Юла',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.youla',
                    'app_store_id' => '1016489154',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/d5/57/5e/d5575e43-ee5f-b3ff-8302-18387f086475/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'mailru' => [
            'id' => 'mailru',
            'active' => true,
            'in_store' => false,
            'title' => 'Почта Mail.RU',
            'aliases' => ['Mail.ru', 'Mail', 'Почта Mail', 'MailRU'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/f3/4a/e2/f34ae261-986a-2844-82bc-a5d673de3542/Placeholder.mill/0x300h.png',
            'priority' => 72,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Почта Mail.RU',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.mail.mail',
                    'app_store_id' => '511310430',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/f3/4a/e2/f34ae261-986a-2844-82bc-a5d673de3542/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-music' => [
            'id' => 'vk-music',
            'active' => true,
            'in_store' => false,
            'title' => 'ВК Музыка',
            'aliases' => ['VK Music', 'VK Музыка', 'ВКонтакте Музыка'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/e1/54/59/e15459cb-4352-445b-be9f-3d964245275c/Placeholder.mill/0x300h.png',
            'priority' => 71,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВК Музыка',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.vkclient.music',
                    'app_store_id' => '1054372220',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/e1/54/59/e15459cb-4352-445b-be9f-3d964245275c/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-video' => [
            'id' => 'vk-video',
            'active' => true,
            'in_store' => false,
            'title' => 'ВК Видео',
            'aliases' => ['VK Video', 'VK Видео', 'ВКонтакте Видео'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/1e/67/78/1e677896-108a-1c4b-27f0-de2186e28bb6/Placeholder.mill/0x300h.png',
            'priority' => 70,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВК Видео',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.vkvideo',
                    'app_store_id' => '6447614666',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/1e/67/78/1e677896-108a-1c4b-27f0-de2186e28bb6/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'mail-cloud' => [
            'id' => 'mail-cloud',
            'active' => true,
            'in_store' => false,
            'title' => 'Облако Mail.ru',
            'aliases' => ['Cloud Mail', 'Mail Cloud', 'Облако Mail', 'Mail.ru Cloud'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/ad/32/11/ad3211fd-324e-5e88-1214-9526ae6942c9/Placeholder.mill/0x300h.png',
            'priority' => 69,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Облако Mail.ru',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.mail.cloud',
                    'app_store_id' => '696551382',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/ad/32/11/ad3211fd-324e-5e88-1214-9526ae6942c9/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-messenger' => [
            'id' => 'vk-messenger',
            'active' => true,
            'in_store' => false,
            'title' => 'ВК Мессенджер',
            'aliases' => ['VK Messenger', 'VK IM'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/f9/c2/af/f9c2afca-ff1a-31ec-c4c7-d830f837a809/Placeholder.mill/0x300h.png',
            'priority' => 68,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВК Мессенджер',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.im',
                    'app_store_id' => '1441659687',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/f9/c2/af/f9c2afca-ff1a-31ec-c4c7-d830f837a809/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'dzen' => [
            'id' => 'dzen',
            'active' => true,
            'in_store' => false,
            'title' => 'Дзен',
            'aliases' => ['Dzen', 'Yandex Zen', 'Яндекс Дзен', 'Zen'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e6/98/8a/e6988a28-4bb2-d3ea-c39f-36f3fd12fa06/Placeholder.mill/0x300h.png',
            'priority' => 67,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Дзен',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.yandex.zen',
                    'app_store_id' => '1343242452',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e6/98/8a/e6988a28-4bb2-d3ea-c39f-36f3fd12fa06/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-dating' => [
            'id' => 'vk-dating',
            'active' => true,
            'in_store' => false,
            'title' => 'ВК Знакомства',
            'aliases' => ['VK Dating', 'VK Знакомства'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/3c/f3/9a/3cf39ab5-0af3-eed7-aa39-3227fd3a65d7/Placeholder.mill/0x300h.png',
            'priority' => 66,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВК Знакомства',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.love',
                    'app_store_id' => '6449036810',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/3c/f3/9a/3cf39ab5-0af3-eed7-aa39-3227fd3a65d7/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'marusya' => [
            'id' => 'marusya',
            'active' => true,
            'in_store' => false,
            'title' => 'Маруся',
            'aliases' => ['Marusya', 'Mail Marusya'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/05/81/1f/05811fcf-6961-ed1f-1b60-fe728f708303/AppIcon-0-0-1x_U007emarketing-0-10-0-85-220.png/0x300h.png',
            'priority' => 65,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'Маруся',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.mail.search.electroscope',
                    'app_store_id' => '1467719381',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/05/81/1f/05811fcf-6961-ed1f-1b60-fe728f708303/AppIcon-0-0-1x_U007emarketing-0-10-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-mail' => [
            'id' => 'vk-mail',
            'active' => true,
            'in_store' => false,
            'title' => 'VK Mail',
            'aliases' => ['VK Mail', 'ВК Почта'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/40/16/17/401617a8-2603-88d6-bdf5-ef87c4f3ce00/Placeholder.mill/0x300h.png',
            'priority' => 64,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'VK Mail',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.mail',
                    'app_store_id' => '1563419339',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/40/16/17/401617a8-2603-88d6-bdf5-ef87c4f3ce00/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-clips' => [
            'id' => 'vk-clips',
            'active' => true,
            'in_store' => false,
            'title' => 'ВК Клипы',
            'aliases' => ['VK Clips', 'ВК Клипы'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/62/0d/fe/620dfeb6-c875-8b24-de71-bbfc4ac98423/AppIcon-0-0-1x_U007emarketing-0-7-0-P3-85-220.png/0x300h.png',
            'priority' => 63,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'ВК Клипы',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.clips',
                    'app_store_id' => '1615733452',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/62/0d/fe/620dfeb6-c875-8b24-de71-bbfc4ac98423/AppIcon-0-0-1x_U007emarketing-0-7-0-P3-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-workspace' => [
            'id' => 'vk-workspace',
            'active' => true,
            'in_store' => false,
            'title' => 'VK Workspace',
            'aliases' => ['VK Workspace', 'VK Teams', 'VK WorkSpace'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/ea/da/80/eada80b5-eb8d-9e27-3356-5a241bf3e79b/Placeholder.mill/0x300h.png',
            'priority' => 62,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'VK Workspace',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'ru.mail.biz.avocado',
                    'app_store_id' => '1459096573',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/ea/da/80/eada80b5-eb8d-9e27-3356-5a241bf3e79b/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'vk-play' => [
            'id' => 'vk-play',
            'active' => true,
            'in_store' => false,
            'title' => 'VK Play',
            'aliases' => ['VK Play', 'ВК Плей', 'VKPlay'],
            'app_store_url' => null,
            'color' => '#0077FF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/3b/f8/46/3bf84685-98ff-0d04-b55e-cb98b985ff70/Placeholder.mill/0x300h.png',
            'priority' => 61,
            'category' => 'vk',
            'versions' => [
                [
                    'title' => 'VK Play',
                    'description' => '',
                    'version' => '',
                    'bundle_id' => 'com.vk.play',
                    'app_store_id' => '1513171161',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/3b/f8/46/3bf84685-98ff-0d04-b55e-cb98b985ff70/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'avito' => [
            'id' => 'avito',
            'active' => true,
            'in_store' => true,
            'title' => 'Авито',
            'aliases' => ['Avito', 'Авито объявления', 'Avito.ru'],
            'app_store_url' => 'https://apps.apple.com/app/id6786287240',
            'color' => '#97CF26',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/f3/ac/14/f3ac141b-fb83-54d1-36c4-4db235025cc8/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
            'priority' => 34,
            'category' => 'avito',
            'versions' => [
                [
                    'title' => 'Anero',
                    'description' => '',
                    'version' => '229.0',
                    'bundle_id' => 'online.anero.app',
                    'app_store_id' => '6786287240',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/cc/4c/15/cc4c1552-55ca-67ba-b0fe-599d82877776/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => true,
                    'source' => 'store',
                    'in_store' => true,
                ],
                [
                    'title' => 'Аукцион Au.ru',
                    'description' => '',
                    'version' => '224.0',
                    'bundle_id' => 'org.reactjs.native.prod.AuReactNativeApp',
                    'app_store_id' => '1467701468',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/35/30/8f/35308fb1-ab1d-a7c5-de03-67ac816c73e6/Placeholder.mill/0x300h.png',
                    'min_ios' => '16.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Авито',
                    'description' => '',
                    'version' => '200.5',
                    'bundle_id' => 'com.avito.ios',
                    'app_store_id' => '417281773',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/f3/ac/14/f3ac141b-fb83-54d1-36c4-4db235025cc8/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'appbank' => [
            'id' => 'appbank',
            'active' => true,
            'in_store' => false,
            'title' => 'AppBank',
            'aliases' => ['App Bank', 'AppBank.pw'],
            'app_store_url' => null,
            'color' => '#1A1A2E',
            'icon_url' => 'https://pwa.appbank.pw/icons/logo-new.png',
            'priority' => 110,
            'category' => 'appbank',
            'versions' => [
                [
                    'title' => 'MoodPetal',
                    'description' => '',
                    'version' => '2.4',
                    'bundle_id' => 'com.ars3nb.MoodJournal',
                    'app_store_id' => '6760329045',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/24/a6/8b/24a68b8f-8cab-c6ca-bb44-456ef87af906/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
        'happ' => [
            'id' => 'happ',
            'active' => true,
            'in_store' => true,
            'title' => 'Happ',
            'aliases' => [
                'Happ Proxy',
                'Happ - Proxy Utility',
                'Happ VPN',
                'Happ Plus',
                'Happ - Proxy Utility Plus',
                'Happ - Proxy Utility+',
            ],
            'app_store_url' => 'https://apps.apple.com/app/id6504287215',
            'color' => '#5B7CFF',
            'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/49/1c/4c/491c4c55-eeac-a403-448c-4a24dab19aa1/Placeholder.mill/0x300h.png',
            'priority' => 32,
            'category' => 'happ',
                                                                                                 
            'versions' => [
                [
                    'title' => 'Happ - Proxy Utility Plus',
                    'description' => '',
                    'version' => '5.3.0',
                    'bundle_id' => 'su.ffg.happ.ruplus2',
                    'app_store_id' => '6788279553',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/49/1c/4c/491c4c55-eeac-a403-448c-4a24dab19aa1/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => true,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Happ - Proxy Utility',
                    'description' => 'Доступно во всех регионах, кроме РФ. Нужен Apple ID не из России.',
                    'version' => '5.2.0',
                    'bundle_id' => 'su.ffg.happ',
                    'app_store_id' => '6504287215',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/49/1c/4c/491c4c55-eeac-a403-448c-4a24dab19aa1/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'store',
                    'in_store' => true,
                ],
                [
                    'title' => 'Happ - Proxy Utility+',
                    'description' => '',
                    'version' => '4.13.0',
                    'bundle_id' => 'su.ffg.happ.ruplus',
                    'app_store_id' => '6783623643',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/49/1c/4c/491c4c55-eeac-a403-448c-4a24dab19aa1/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
                [
                    'title' => 'Happ - Proxy Utility Plus',
                    'description' => '',
                    'version' => '4.12.0',
                    'bundle_id' => 'su.ffg.happ.plus',
                    'app_store_id' => '6746188973',
                    'icon_url' => 'https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/49/1c/4c/491c4c55-eeac-a403-448c-4a24dab19aa1/Placeholder.mill/0x300h.png',
                    'min_ios' => '15.0',
                    'is_latest' => false,
                    'source' => 'removed',
                    'in_store' => false,
                ],
            ],
        ],
    ];

                                                   
                                                                                   
                                                                  
    foreach ($catalog as &$app) {
        if (isset($app['versions']) && is_array($app['versions'])) {
            foreach ($app['versions'] as &$ver) {
                if (!array_key_exists('active', $ver)) {
                    $aid = trim((string)($ver['app_store_id'] ?? ''));
                    $ver['active'] = ($aid !== '' && $aid !== 'NONE');
                }
            }
        }
    }
    unset($app, $ver);

    return $catalog;
}

function signum_app_visible_to_client(array $app, string $clientVersion): bool
{
    if (empty($app['active'])) {
        return false;
    }

    // Minimum-version gate. `visible_for_versions` is an exact-match allowlist,
    // which cannot express "this release and everything after it" without
    // listing versions that do not exist yet.
    //
    // A TestFlight entry defaults to 1.1.4 even when the row forgets to say so:
    // older clients have no TestFlight screen, so the card would open the
    // ordinary install flow and fail on an app that was never meant to be
    // downloaded as an IPA.
    $minClient = trim((string)($app['min_client_version'] ?? ''));
    if ($minClient === '' && !empty($app['testflight'])) {
        $minClient = '1.1.4';
    }
    if ($minClient !== '') {
        $clientVersion = trim($clientVersion);
        // An unknown client version is treated as too old: better a missing card
        // than one that opens a flow the build cannot carry out.
        if ($clientVersion === '' || signum_compare_builds($clientVersion, $minClient) < 0) {
            return false;
        }
    }

    $allowedVersions = $app['visible_for_versions'] ?? null;
    if (!is_array($allowedVersions) || $allowedVersions === []) {
        return true;
    }

    $clientVersion = trim($clientVersion);
    if ($clientVersion === '') {
        return false;
    }

    foreach ($allowedVersions as $allowedVersion) {
        if ($clientVersion === trim((string)$allowedVersion)) {
            return true;
        }
    }
    return false;
}

function signum_active_catalog_apps(?string $clientVersion = null): array
{
    $clientVersion = $clientVersion ?? trim((string)($_GET['vers'] ?? ''));
    $apps = array_values(array_filter(
        signum_catalog_apps(),
        static fn(array $app): bool => signum_app_visible_to_client($app, $clientVersion)
    ));

    usort($apps, static function (array $left, array $right): int {
        return ($right['priority'] ?? 0) <=> ($left['priority'] ?? 0);
    });

    return $apps;
}

function signum_app_version(array $app): string
{
    foreach ($app['versions'] ?? [] as $version) {
        if (!empty($version['is_latest']) && !empty($version['version'])) {
            return (string)$version['version'];
        }
    }

    foreach ($app['versions'] ?? [] as $version) {
        if (!empty($version['version'])) {
            return (string)$version['version'];
        }
    }

    return (string)($app['version'] ?? '');
}

/**
 * min_ios of the build the catalogue card stands for. The client used to pull
 * this with one info.php call per app — 45 sequential round trips on a full
 * catalogue — purely because the summary lacked this single key.
 */
function signum_app_min_ios(array $app): string
{
    foreach ($app['versions'] ?? [] as $version) {
        if (!empty($version['is_latest']) && !empty($version['min_ios'])) {
            return (string)$version['min_ios'];
        }
    }

    foreach ($app['versions'] ?? [] as $version) {
        if (!empty($version['min_ios'])) {
            return (string)$version['min_ios'];
        }
    }

    return (string)($app['min_ios'] ?? '');
}

function signum_catalog_app_store_ids(array $app): array
{
    $ids = [];
    foreach (($app['versions'] ?? []) as $version) {
        $id = trim((string)($version['app_store_id'] ?? ''));
        if ($id !== '' && ctype_digit($id)) {
            $ids[$id] = true;
        }
    }
    $url = (string)($app['app_store_url'] ?? '');
    if ($url !== '' && preg_match('~/id(\d+)~', $url, $m)) {
        $ids[$m[1]] = true;
    }
    return array_map('strval', array_keys($ids));
}

function signum_catalog_summary(array $app): array
{
    $summary = [
        'id' => $app['id'],
        'active' => $app['active'],
        'in_store' => $app['in_store'],
        'title' => $app['title'],
        'badge' => signum_resolve_badge($app),
        'version' => signum_app_version($app),
        'min_ios' => signum_app_min_ios($app),
        'color' => $app['color'],
        'icon_url' => $app['icon_url'],
        'app_store_url' => $app['app_store_url'] ?? null,
        'category' => $app['category'] ?? 'app',
        'aliases' => $app['aliases'] ?? [],
        // Same App Store ids as the versions behind this card: the client
        // merges a catalogue card and an App Store search hit with one id.
        'app_store_ids' => signum_catalog_app_store_ids($app),
    ];
    if (!empty($app['activation']) && is_array($app['activation'])) {
        $summary['activation'] = $app['activation'];
    }
    // This function is a hard whitelist: a key not copied here never reaches
    // main.php, so a TestFlight card would render as an ordinary IPA install.
    if (!empty($app['testflight']) && is_array($app['testflight'])) {
        $summary['testflight'] = $app['testflight'];
    }
    return $summary;
}

function signum_enrich_app(array $app, ?string $iosVersion = null): array
{
    unset($app['bundle_id'], $app['app_store_id'], $app['min_ios'], $app['visible_for_versions'],
          $app['min_client_version']);
    $app['version'] = signum_app_version($app);
    $app['versions'] = signum_filter_versions_for_ios($app, $iosVersion);
    $app['badge'] = signum_resolve_badge($app);
    return $app;
}

function signum_enrich_version(array $app, array $version): array
{
    $version['title'] = (string)($version['title'] ?? $version['label'] ?? ($app['title'] ?? 'Приложение'));
    $version['description'] = (string)($version['description'] ?? '');
    $version['icon_url'] = (string)($version['icon_url'] ?? $app['icon_url'] ?? '');
    $version['badge'] = signum_resolve_badge([
        'badge' => $version['badge'] ?? null,
        'in_store' => $version['in_store'] ?? false,
    ]);
    // external_version_id is kept on purpose: Apple refuses the newest builds
    // of some pulled apps, and pinning a build it still serves is the only way
    // to restore them. No catalogue row used this key before, so nothing that
    // worked before changes.
    unset($version['externalVersionId'], $version['active']);
    return $version;
}

function signum_enrich_versions(array $app): array
{
    return array_values(array_map(
        static fn(array $version): array => signum_enrich_version($app, $version),
        $app['versions'] ?? []
    ));
}

function signum_filter_versions_for_ios(array $app, ?string $iosVersion): array
{
    $versions = signum_enrich_versions($app);
    if ($iosVersion === null || $iosVersion === '') {
        return $versions;
    }

    return array_values(array_filter(
        $versions,
        static fn(array $version): bool => signum_compare_builds($iosVersion, (string)($version['min_ios'] ?? '0')) >= 0
    ));
}

function signum_get_app_or_null(string $id, ?string $clientVersion = null): ?array
{
    $clientVersion = $clientVersion ?? trim((string)($_GET['vers'] ?? ''));
    $catalog = signum_catalog_apps();
    if ($id === '' || !isset($catalog[$id]) || !signum_app_visible_to_client($catalog[$id], $clientVersion)) {
        return null;
    }
    return $catalog[$id];
}

function signum_ota_releases(): array
{
    if (!is_file(SIGNUM_RELEASE_MANIFEST)) {
        return [];
    }
    $releases = require SIGNUM_RELEASE_MANIFEST;
    return is_array($releases) ? $releases : [];
}
function signum_ota_release(?string $platform = null): ?array
{
    $platform = signum_normalize_update_platform($platform ?? 'windows');
    $release = signum_ota_releases()[$platform] ?? null;
    if (!is_array($release)) {
        return null;
    }
    $version = trim((string)($release['version'] ?? ''));
    $downloadPath = trim((string)($release['download_url'] ?? ''));
    if ($version === '' || $downloadPath === '' || !str_starts_with($downloadPath, '/releases/')) {
        return null;
    }
    $sha256 = strtolower(trim((string)($release['sha256'] ?? '')));
    return [
        'platform' => $platform,
        'version' => $version,
        'build' => max(0, (int)($release['build'] ?? 0)),
        'mandatory' => !empty($release['mandatory']),
        'notes' => trim((string)($release['notes'] ?? '')),
        'download_url' => signum_base_url() . $downloadPath,
        'deb_download_url' => isset($release['deb_download_url']) && str_starts_with($release['deb_download_url'], '/releases/') ? signum_base_url() . $release['deb_download_url'] : null,
        'deb_sha256' => isset($release['deb_sha256']) && preg_match('/^[a-f0-9]{64}$/i', $release['deb_sha256']) ? strtolower($release['deb_sha256']) : null,
        'sha256' => preg_match('/^[a-f0-9]{64}$/', $sha256) ? $sha256 : null,
        'published_at' => trim((string)($release['published_at'] ?? '')),
        'min_client_version' => trim((string)($release['min_client_version'] ?? SIGNUM_MIN_CLIENT_VERSION)),
    ];
}
function signum_ota_min_client_version(?string $platform = null): ?string
{
    $release = signum_ota_release($platform);
    $minimum = trim((string)($release['min_client_version'] ?? ''));
    return $minimum !== '' ? $minimum : null;
}
function signum_has_ota_update(string $clientVersion, int $clientBuild, ?array $release = null): bool
{
    if ($release === null) {
        return false;
    }
    if ($clientVersion === '') {
        return true;
    }
    if (signum_compare_builds($clientVersion, (string)$release['version']) < 0) {
        return true;
    }
    return $clientBuild < (int)$release['build'];
}
   
                                                                                           
   
function signum_client_is_supported(?string $clientVersion, ?string $platform = null): bool
{
    $minimum = signum_ota_min_client_version($platform);
    if ($minimum === null) {
        return true;
    }
    $version = trim((string)$clientVersion);
    return $version !== '' && signum_compare_builds($version, $minimum) >= 0;
}
   
                                                                             
                                                           
   
function signum_require_min_client(?array $client = null): void
{
    $client = $client ?? signum_client_context();
    $platform = signum_normalize_update_platform((string)($client['platform'] ?? 'windows'));
    $version = (string)($client['vers'] ?? '');
    if (signum_client_is_supported($version, $platform)) {
        return;
    }
    $release = signum_ota_release($platform);
    $minimum = signum_ota_min_client_version($platform);
    signum_json_response([
        'ok' => false,
        'error' => 'client_outdated',
        'message' => 'Эта версия Signum устарела. Обновите приложение до версии ' . $minimum . ' или новее.',
        'min_client_version' => $minimum,
        'latest_version' => $release['version'] ?? null,
        'download_url' => $release['download_url'] ?? null,
        'sha256' => $release['sha256'] ?? null,
        'platform' => $platform,
    ], 426);
}
function signum_auto_purchase_enabled(): bool
{
    // Keep older clients paused until a fixed release can opt in.
    return false;
}

function signum_auto_purchase_items(?string $clientVersion = null): array
{
    $items = [];
    foreach (signum_active_catalog_apps($clientVersion) as $app) {
        if (array_key_exists('auto_purchase', $app) && empty($app['auto_purchase'])) {
            continue;
        }
        $appId = (string)($app['id'] ?? '');
        if ($appId === '') {
            continue;
        }
        foreach ($app['versions'] ?? [] as $version) {
            if (empty($version['in_store'])) {
                continue;
            }
            if (array_key_exists('auto_purchase', $version) && empty($version['auto_purchase'])) {
                continue;
            }
            $storeId = trim((string)($version['app_store_id'] ?? ''));
            if ($storeId === '' || $storeId === 'NONE' || !ctype_digit($storeId)) {
                continue;
            }
            $bundleId = trim((string)($version['bundle_id'] ?? ''));
            $items[] = [
                'key' => $storeId,
                'app_id' => $appId,
                'app_title' => (string)($app['title'] ?? $appId),
                'title' => (string)($version['title'] ?? $version['label'] ?? ($app['title'] ?? $appId)),
                'version' => (string)($version['version'] ?? ''),
                'bundle_id' => $bundleId !== '' && $bundleId !== 'NONE' ? $bundleId : $storeId,
                'app_store_id' => $storeId,
                'min_ios' => isset($version['min_ios']) ? (string)$version['min_ios'] : null,
                'category' => (string)($app['category'] ?? 'other'),
                'in_store' => true,
            ];
        }
    }

    usort($items, static function (array $a, array $b): int {
        return strcmp((string)$a['app_title'], (string)$b['app_title'])
            ?: strcmp((string)$a['title'], (string)$b['title']);
    });

    return $items;
}

function signum_auto_purchase_fingerprint(array $items): string
{
    $keys = array_values(array_unique(array_map(
        static fn(array $item): string => (string)($item['key'] ?? ''),
        $items
    )));
    sort($keys);
    return hash('sha256', implode(',', $keys));
}

function signum_auto_purchase_payload(?string $clientVersion = null): array
{
    $enabled = signum_auto_purchase_enabled();
    $items = $enabled ? signum_auto_purchase_items($clientVersion) : [];
    return [
        'type' => 'auto_purchase',
        'enabled' => $enabled,
        'count' => count($items),
        'fingerprint' => signum_auto_purchase_fingerprint($items),
        'items' => $items,
        'message' => 'Приложения банков и сервисов из App Store, которые можно купить на Apple ID',
    ];
}
