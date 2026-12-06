# ipatool-cpp (движок v5) — вендорная копия

| Поле | Значение |
|------|----------|
| Upstream | https://github.com/Sorvigolova/ipatool |
| Тег | `v1.3.7` |
| Коммит | `852bb24ef1e0aef01812b94d76721cab5c3c391f` («Update release.yml», 2026-12-06T11:57:03+04:00) |
| Дата вендоринга | 2026-12-06 |
| Лицензия | MIT (© 2021 Majd Alfhaily), см. `LICENSE` — совместима с распространением в составе Signum; текст лицензии обязан идти вместе с бинарём |

## Раскладка

```text
third_party/ipatool-cpp/
├── LICENSE            копия upstream/LICENSE
├── SIGNUM-VENDOR.md   этот файл
├── upstream/          дерево тега v1.3.7 как есть (git archive, без .git) — НЕ править руками
└── patches/           правки Signum, накладываются scripts/build-ipatool-cpp.sh
```

`upstream/` держим побайтно равным тегу: обновление до новой версии — это
`git archive <tag> | tar -x -C upstream`, после чего патчи проверяются через
`git apply --check`. Все изменения Signum живут только в `patches/`.

### Размер

Дерево занимает ~35 МБ, из них ~34 МБ — `upstream/binary_assets/`
(Apple `AppleMediaServices` 5.1 МБ, `CoreADI` 1.7 МБ, `CoreFP` 22 МБ,
`CoreFP.icxs` 6.6 МБ). Upstream коммитит их намеренно: `binary_resources.rc` /
`binary_embedded_assets.h` вшивают их в `ipatool` при сборке, без них движок
не соберётся. SHA-256:

```text
c6db774de706cfcb9a833d8ab72a83f796942d615ba12164b31af504bddc265a  AppleMediaServices
2038e97a33e6d131dc09efd9f8a98ba9bf8693e47953ece49c840ee3d5d6dbc4  CoreADI
60a233acf7651f44d6a508bb024bc9389407214eeee846f29e90052188cefb7a  CoreFP
2a075902a2984ef1424e39a09653f667bf47374967b1616d3a43f7c645ad3559  CoreFP.icxs
```

## Локальные патчи

Пока нет — дерево совпадает с upstream.
