#!/usr/bin/env bash
# Puts the rewritten Vantage history on GitHub. Made for a GitHub Codespace (works in any clone of jbbmans/vantage):
#
#   git fetch -q origin claude/project-thread-mvotb1 && bash <(git show FETCH_HEAD:push-rewrite.sh)
#
# One atomic push: main and v5.0.0 rewritten, the 31 other branches rewritten in place, the 68 merged claude/ and
# codex/ branches and the staging branch deleted. Every ref carries a lease on the value it had when the history was
# rewritten, so if anything on GitHub moved since, GitHub refuses the whole push and nothing changes. Dependabot's
# branches are not touched. The rewritten commits come from the staging branch; nothing else is downloaded.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
STAGE=refs/heads/claude/project-thread-mvotb1

echo "1/4 Fetching every branch from GitHub..."
git fetch --quiet origin '+refs/heads/*:refs/remotes/origin/*'
STAGED=$(git rev-parse refs/remotes/origin/claude/project-thread-mvotb1)
test "$(git rev-parse "$STAGED^1")" = 7dc8cad4644cfd47a59c4fad6bd9b49d698bf27e

echo "2/4 Checking the rewritten commits..."
TAG=$(printf 'object 6ebdcc2fbfb0e5f52a2a067fe90c865dfaf0dfee\ntype commit\ntag v5.0.0\ntagger github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com> 1790980579 +0000\n\nVantage v5.0.0\n' | git mktag)
test "$TAG" = 9135b46826c9fa341c593fc8d0c215844f499f8a
for sha in $(grep -o -E '^[0-9a-f]{40}:' <<'NEW' | tr -d :
7dc8cad4644cfd47a59c4fad6bd9b49d698bf27e:refs/heads/main
9135b46826c9fa341c593fc8d0c215844f499f8a:refs/tags/v5.0.0
498750aaec39150cca1a86abd47266d5807653af:refs/heads/audit/enterprise-api-ui
5f366cb56d1205e150975279af2f36cfd7b7a6d8:refs/heads/audit/security-incidents-ui
92c701b75790a95b6415c39b086975f8a203d6e0:refs/heads/audit/vantage-3-7-overhaul-plan
ae940fa9fb7a7daba6e40a5578da38c6383bf65e:refs/heads/audit/wcag-2-2-evidence
9859fe6d1b5614a29dddb8b79092fc2fa8ec3648:refs/heads/brand/corporate-refresh-2026
bd31ad598ee444462d7e2fdfd4349473a9d9ac8c:refs/heads/chatgpt-vantage-unified-preview
0f7fefc22f3085cce66d87baea7f85f31a13d736:refs/heads/claude/exciting-goodall-5f7q6e
5d3ec93336214e6b4024f5c4b691739e5b31a68c:refs/heads/claude/vantage-restore-enterprise-llq8d8
2af247b71995a262153beb54845239475b222a48:refs/heads/codex/cradle-to-grave-hardening
f17f4c8f0ca46e4b097a32b9a01fec093273556c:refs/heads/codex/genai-inline-workflows
48724977aed7871322c29195d451c1c6ce8d498b:refs/heads/codex/vantage-4-foundation-overhaul
20246f3090bd4830eb52aa8f501bf40bd29dd186:refs/heads/codex/vantage-ai-editable
db2cd27b531bcb92fd8f1b9702c6f85c9d914f9d:refs/heads/codex/vantage-enterprise-api
600a6980de5e9ba5aa5455d2bb7f4ca1e87f511b:refs/heads/codex/vantage-genai-mil-integration
1c6dee28c7b12d367593b9263ac9d1dc368a561f:refs/heads/codex/vantage-postgresql-migration-path
bdfdbcf066a666bcd21837cac7a3307762775064:refs/heads/codex/vantage-security-incidents
0df2e999854e83cae7e5d7c042189ba26c7d5040:refs/heads/experience/public-site-motion-2026
7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials
7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-2
7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-final
7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-impl
7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-use
8003e757137520b5b2c551009dbb0aff54317ee3:refs/heads/feature/fmra-responsibility-routing
bebc40fa6a3832235e208602eefcd982976ccae1:refs/heads/fix/direct-email-delivery
9294732d3f2d74b1678086074e2474aef4892613:refs/heads/fix/favicon-refresh-2026
d7465c3a97319b78dc128a785508559e6389d565:refs/heads/fix/vantage-3.6-audit
5a02f4054fd6bffbcb7b672f2550a0ba36fa009d:refs/heads/improve/financial-workflow-review-20261119
728663846353a23c0e915b35f4b355811c8f2086:refs/heads/login/reference-refresh-2026
5061c90f86c4cd3a4bfd09e9799bee67d7c19b9b:refs/heads/release/vantage-3.6
23b815fd3af3d698bab437675feedfa163e4cef8:refs/heads/seo-video-growth-2026-09-14
c169da5075d23d5aa86493c16beac198cfcf4590:refs/heads/v3.4-phase1-tenancy
NEW
); do git cat-file -e "$sha" 2>/dev/null || { echo "Missing rewritten object $sha"; exit 1; }; done
test "$(git log -1 --format='%an <%ae>' 7dc8cad4644cfd47a59c4fad6bd9b49d698bf27e)" = 'jbbmans <boletzjohn@gmail.com>'

push() {
  git "$@" push --quiet --atomic origin \
    --force-with-lease=refs/heads/main:4f0931f4a065181f34780c19bb936f93dd6b1cfb \
    7dc8cad4644cfd47a59c4fad6bd9b49d698bf27e:refs/heads/main \
    --force-with-lease=refs/tags/v5.0.0:5b89cfc472414578e6cd87d411e7a7bd7d94e0b9 \
    9135b46826c9fa341c593fc8d0c215844f499f8a:refs/tags/v5.0.0 \
    --force-with-lease=refs/heads/audit/enterprise-api-ui:7cca7643428f53f64149020b1790734c80f6933f \
    498750aaec39150cca1a86abd47266d5807653af:refs/heads/audit/enterprise-api-ui \
    --force-with-lease=refs/heads/audit/security-incidents-ui:46a0803fb06f5352291f2f15b760987e59008de2 \
    5f366cb56d1205e150975279af2f36cfd7b7a6d8:refs/heads/audit/security-incidents-ui \
    --force-with-lease=refs/heads/audit/vantage-3-7-overhaul-plan:b4954ff8737cd75e77ecf3b17fdc3a80bd4f4d4e \
    92c701b75790a95b6415c39b086975f8a203d6e0:refs/heads/audit/vantage-3-7-overhaul-plan \
    --force-with-lease=refs/heads/audit/wcag-2-2-evidence:01934dd23a079598c26a9c85de6c5b08909f43c7 \
    ae940fa9fb7a7daba6e40a5578da38c6383bf65e:refs/heads/audit/wcag-2-2-evidence \
    --force-with-lease=refs/heads/brand/corporate-refresh-2026:d6767416bade685d1bf6a37c2926182b5787aa83 \
    9859fe6d1b5614a29dddb8b79092fc2fa8ec3648:refs/heads/brand/corporate-refresh-2026 \
    --force-with-lease=refs/heads/chatgpt-vantage-unified-preview:946b85dd4cab630480b0feca8deab7d61d444893 \
    bd31ad598ee444462d7e2fdfd4349473a9d9ac8c:refs/heads/chatgpt-vantage-unified-preview \
    --force-with-lease=refs/heads/claude/audit-fixes-security-ux:4b6f2de2993172f95facf3dfd60016331185a209 \
    :refs/heads/claude/audit-fixes-security-ux \
    --force-with-lease=refs/heads/claude/audit-fixes-seo-favicon:7cdb210749442bd89077031665fc9f499c6dc080 \
    :refs/heads/claude/audit-fixes-seo-favicon \
    --force-with-lease=refs/heads/claude/exciting-goodall-5f7q6e:09e0f71a60ad88b5424290cca8318c881f0376ad \
    0f7fefc22f3085cce66d87baea7f85f31a13d736:refs/heads/claude/exciting-goodall-5f7q6e \
    --force-with-lease=refs/heads/claude/project-thread-0gdte4:40208796f0192816974f24772be94bb7b0d78373 \
    :refs/heads/claude/project-thread-0gdte4 \
    --force-with-lease=refs/heads/claude/project-thread-3btx3e:dd6bf7f1ebda3c7b564736c9342cb0f34600c157 \
    :refs/heads/claude/project-thread-3btx3e \
    --force-with-lease=refs/heads/claude/project-thread-3du46u:7b96ba6b45aeb904ae0826a009330c0c5163b044 \
    :refs/heads/claude/project-thread-3du46u \
    --force-with-lease=refs/heads/claude/project-thread-3ea2ox:aeffe985f76aba0d22f63b131aafe0c4e0be5cb4 \
    :refs/heads/claude/project-thread-3ea2ox \
    --force-with-lease=refs/heads/claude/project-thread-55jda5:efaba29bd211bf3ea7d04d9a714f516df45973fd \
    :refs/heads/claude/project-thread-55jda5 \
    --force-with-lease=refs/heads/claude/project-thread-5uuyhf:e73f3cb97d225dd7412bf18db66f12643b308494 \
    :refs/heads/claude/project-thread-5uuyhf \
    --force-with-lease=refs/heads/claude/project-thread-5wgde0:d95d47157225e6323dc5c587abb487989c8c03a5 \
    :refs/heads/claude/project-thread-5wgde0 \
    --force-with-lease=refs/heads/claude/project-thread-6qkd0c:dfeaf3910f31f363da73bd35e504a42162e59bcc \
    :refs/heads/claude/project-thread-6qkd0c \
    --force-with-lease=refs/heads/claude/project-thread-6tnc7g:83ae63d07e16f499a8d43f9558448aab357a039c \
    :refs/heads/claude/project-thread-6tnc7g \
    --force-with-lease=refs/heads/claude/project-thread-781n3x:e71ee65ece130aad57cb8a4f21b4576939ccedfe \
    :refs/heads/claude/project-thread-781n3x \
    --force-with-lease=refs/heads/claude/project-thread-7xh1qu:528d57207e88d0b3633caf0f2b4c629c8e79c774 \
    :refs/heads/claude/project-thread-7xh1qu \
    --force-with-lease=refs/heads/claude/project-thread-8ny0f9:b29d3de7c74d2d8569a4b47fa230910b0673c8a9 \
    :refs/heads/claude/project-thread-8ny0f9 \
    --force-with-lease=refs/heads/claude/project-thread-95wpxs:0e6af1c05353be35d66b0bbd53f55defa04b4146 \
    :refs/heads/claude/project-thread-95wpxs \
    --force-with-lease=refs/heads/claude/project-thread-a8e083:083a0a1efb161ff66de89e28cdc7f8c54d4d59fb \
    :refs/heads/claude/project-thread-a8e083 \
    --force-with-lease=refs/heads/claude/project-thread-bb5kvd:38e923a30d39304867fd6c1665e0304f65be7dcc \
    :refs/heads/claude/project-thread-bb5kvd \
    --force-with-lease=refs/heads/claude/project-thread-c511ra:c718bcf36e09449fd4bbda86cab637eb39b82fa2 \
    :refs/heads/claude/project-thread-c511ra \
    --force-with-lease=refs/heads/claude/project-thread-cmtv5n:aaf28a6cb42c50d1a2ecd85d0a5eba6fe6baa6cb \
    :refs/heads/claude/project-thread-cmtv5n \
    --force-with-lease=refs/heads/claude/project-thread-edqwg3:5050835b124d3041cfe44898f18f551712a898c5 \
    :refs/heads/claude/project-thread-edqwg3 \
    --force-with-lease=refs/heads/claude/project-thread-eyocp5:c8a56e7660b2c6a0a65ea2e65db9ba149ac4b886 \
    :refs/heads/claude/project-thread-eyocp5 \
    --force-with-lease=refs/heads/claude/project-thread-f6c7ka:7a96929c5c0f4111b0240b1ebdaa3390881242f7 \
    :refs/heads/claude/project-thread-f6c7ka \
    --force-with-lease=refs/heads/claude/project-thread-fmhklt:15916d3a5e2fc60e5a6be3ead672c5811cef974e \
    :refs/heads/claude/project-thread-fmhklt \
    --force-with-lease=refs/heads/claude/project-thread-gtnbp9:edb405de3363d8cfcb8b1fa3247d8f62021a19bf \
    :refs/heads/claude/project-thread-gtnbp9 \
    --force-with-lease=refs/heads/claude/project-thread-hfhhr4:edfb5863b1bd8bb0f8916e92468960445e4dfcc7 \
    :refs/heads/claude/project-thread-hfhhr4 \
    --force-with-lease=refs/heads/claude/project-thread-hp4z2w:1a793f46bf46d4c6bdb9a0e1f51ffe881628ad36 \
    :refs/heads/claude/project-thread-hp4z2w \
    --force-with-lease=refs/heads/claude/project-thread-ipyd7d:81da8f0e64379ef87e107eaf60c8d00fbf36f57f \
    :refs/heads/claude/project-thread-ipyd7d \
    --force-with-lease=refs/heads/claude/project-thread-j1npr4:ccb0ab70b9cf65f4a5bf9486b624d34d8fdfe781 \
    :refs/heads/claude/project-thread-j1npr4 \
    --force-with-lease=refs/heads/claude/project-thread-j4zsht:67d9e3507ab12af2d4702aa246b7c9cbd1b16dd3 \
    :refs/heads/claude/project-thread-j4zsht \
    --force-with-lease=refs/heads/claude/project-thread-jv3iep:777a27cf1da1cd05e04cc55b3844ce9b828f598f \
    :refs/heads/claude/project-thread-jv3iep \
    --force-with-lease=refs/heads/claude/project-thread-kigygv:f1a98efcd0add09322c7a4547f663e0f063cd52c \
    :refs/heads/claude/project-thread-kigygv \
    --force-with-lease=refs/heads/claude/project-thread-l218oa:547ce9cb0832432ad8cc728ddef766b8eaa21678 \
    :refs/heads/claude/project-thread-l218oa \
    --force-with-lease=refs/heads/claude/project-thread-l9ccap:728d841f2ca29175b050ad08eb9250b3b61caf8a \
    :refs/heads/claude/project-thread-l9ccap \
    --force-with-lease=refs/heads/claude/project-thread-lkdqen:b14ff4b147b60ade5780fa0af5b60041d9eb5d1f \
    :refs/heads/claude/project-thread-lkdqen \
    --force-with-lease=refs/heads/claude/project-thread-mouf2m:6e5d1d8e1a24267a0fe238add8597fbc5321e412 \
    :refs/heads/claude/project-thread-mouf2m \
    --force-with-lease=refs/heads/claude/project-thread-mpzcyk:97d22bcfa9f6b0d88bec06ed0f6429e2d0d6cbc8 \
    :refs/heads/claude/project-thread-mpzcyk \
    --force-with-lease=refs/heads/claude/project-thread-mz6dnn:1707335c5a45c8903af8d99d8dc05a4355f7730a \
    :refs/heads/claude/project-thread-mz6dnn \
    --force-with-lease=refs/heads/claude/project-thread-n7f0jr:79da60265c612fb59676ce9e3c7343f8d26d9e31 \
    :refs/heads/claude/project-thread-n7f0jr \
    --force-with-lease=refs/heads/claude/project-thread-orntj2:c22ba84d6224ca33125a2397a9feb2c64a88c8d6 \
    :refs/heads/claude/project-thread-orntj2 \
    --force-with-lease=refs/heads/claude/project-thread-p9p76r:2001e75a29fe700728039973484ca4743e4120e1 \
    :refs/heads/claude/project-thread-p9p76r \
    --force-with-lease=refs/heads/claude/project-thread-pyrrnw:4743424907c1e18449a73ba5f3405e53694ece61 \
    :refs/heads/claude/project-thread-pyrrnw \
    --force-with-lease=refs/heads/claude/project-thread-qe1pd4:59550e29b4902abd8917db1557d36097af37d499 \
    :refs/heads/claude/project-thread-qe1pd4 \
    --force-with-lease=refs/heads/claude/project-thread-qfnq7q:4a62088841471b7537f636fe93a297f67b4853b9 \
    :refs/heads/claude/project-thread-qfnq7q \
    --force-with-lease=refs/heads/claude/project-thread-rblgao:8c8a061e567120cf83382f0f062b4c271674588f \
    :refs/heads/claude/project-thread-rblgao \
    --force-with-lease=refs/heads/claude/project-thread-u3obs8:e65ecb859a835514bf797a2c4fa6df3a77e8785c \
    :refs/heads/claude/project-thread-u3obs8 \
    --force-with-lease=refs/heads/claude/project-thread-ui8gp9:da7ab984379054122ecf1d2f7730899383d0c172 \
    :refs/heads/claude/project-thread-ui8gp9 \
    --force-with-lease=refs/heads/claude/project-thread-uuaxhb:96f0d42408e27f3c283546c798530b6adffde0e8 \
    :refs/heads/claude/project-thread-uuaxhb \
    --force-with-lease=refs/heads/claude/project-thread-v4xivj:ff4e237be02e771a0541c51eee8f831ac9b68436 \
    :refs/heads/claude/project-thread-v4xivj \
    --force-with-lease=refs/heads/claude/project-thread-w1nf8u:812e895f54a66c1778516c444c335da2d79b051b \
    :refs/heads/claude/project-thread-w1nf8u \
    --force-with-lease=refs/heads/claude/project-thread-x083k2:0c61bfd921e88c088e4fc3db9294d6e1f0867c1d \
    :refs/heads/claude/project-thread-x083k2 \
    --force-with-lease=refs/heads/claude/project-thread-xk2lxe:22b841697575be790cd2103ea346d8924c87fbee \
    :refs/heads/claude/project-thread-xk2lxe \
    --force-with-lease=refs/heads/claude/split-domains:b44f6c76ec08ecd3e9621a216863ce29e3aaf005 \
    :refs/heads/claude/split-domains \
    --force-with-lease=refs/heads/claude/task1-mcen-unit-instances:173cbff0d63568fbdc6df4129f332d22d99c5e23 \
    :refs/heads/claude/task1-mcen-unit-instances \
    --force-with-lease=refs/heads/claude/task10-ux-information-architecture-683w7j:cd01ebae685307f565c0cdd51c63b4d4484870b6 \
    :refs/heads/claude/task10-ux-information-architecture-683w7j \
    --force-with-lease=refs/heads/claude/task2-unit-data-isolation-4fbsjv:964387086e79dced54bb99d0adfc7e48fe945dde \
    :refs/heads/claude/task2-unit-data-isolation-4fbsjv \
    --force-with-lease=refs/heads/claude/task3-0sijjt:f4fd28b126b86fd41836c4078fa81f09fec8228e \
    :refs/heads/claude/task3-0sijjt \
    --force-with-lease=refs/heads/claude/task4-admin-vs-unit-manager-4usuao:f06dd11adea7a4b47377cdeb9d4c76f5db567510 \
    :refs/heads/claude/task4-admin-vs-unit-manager-4usuao \
    --force-with-lease=refs/heads/claude/task5-vzs7fq:b5cdf586cab80d610dbc1fb13d31a1d8808163d0 \
    :refs/heads/claude/task5-vzs7fq \
    --force-with-lease=refs/heads/claude/task6-unit-manager-console-7y36st:99bc91ac9485d8c586b184fb34fd47f663450e98 \
    :refs/heads/claude/task6-unit-manager-console-7y36st \
    --force-with-lease=refs/heads/claude/task7-security-audit-ksg7i2:0496ddc4329833aa3c8d805178f769382ad1c7f2 \
    :refs/heads/claude/task7-security-audit-ksg7i2 \
    --force-with-lease=refs/heads/claude/task8-mcen-operations-ikqr5f:ee74fbded7e4f49ebc3958cb74d56b523cc16760 \
    :refs/heads/claude/task8-mcen-operations-ikqr5f \
    --force-with-lease=refs/heads/claude/task9-core-record-architecture-nhwlwi:4b035d03dce4668e5fbaddbe95bb31d54249f4f6 \
    :refs/heads/claude/task9-core-record-architecture-nhwlwi \
    --force-with-lease=refs/heads/claude/vantage-audit-upgrade:255d24e49673214b6088a9c6ec225068a182768d \
    :refs/heads/claude/vantage-audit-upgrade \
    --force-with-lease=refs/heads/claude/vantage-redesign-overhaul-src4wq:d390e1beb50f1964e24db8d21d0c4aa4bced3a11 \
    :refs/heads/claude/vantage-redesign-overhaul-src4wq \
    --force-with-lease=refs/heads/claude/vantage-restore-enterprise-llq8d8:c3c98bfa727468f97b0915f531d508a4cd604749 \
    5d3ec93336214e6b4024f5c4b691739e5b31a68c:refs/heads/claude/vantage-restore-enterprise-llq8d8 \
    --force-with-lease=refs/heads/claude/vantage-tool-email-credentials-5vhf24:e9d540bf97157137d5b90c2b2a44bd9e44332aa5 \
    :refs/heads/claude/vantage-tool-email-credentials-5vhf24 \
    --force-with-lease=refs/heads/claude/vantage-tool-rewrite-ewaqg8:a299aae9e800a3b469238491feacfb759acf7a5d \
    :refs/heads/claude/vantage-tool-rewrite-ewaqg8 \
    --force-with-lease=refs/heads/codex/cradle-to-grave-hardening:610e1ddae8e8ed2296bc186fa4b34a5ab18a09fb \
    2af247b71995a262153beb54845239475b222a48:refs/heads/codex/cradle-to-grave-hardening \
    --force-with-lease=refs/heads/codex/genai-inline-workflows:9e34c87f9ed183142e0fcea8a2c4623725d194bc \
    f17f4c8f0ca46e4b097a32b9a01fec093273556c:refs/heads/codex/genai-inline-workflows \
    --force-with-lease=refs/heads/codex/vantage-3.7-overhaul:4fbc756265833e996e7f9799b61fa4b709df762b \
    :refs/heads/codex/vantage-3.7-overhaul \
    --force-with-lease=refs/heads/codex/vantage-4-foundation-overhaul:6835dbed78f3767f4b77becdf23a35edf0edcbe0 \
    48724977aed7871322c29195d451c1c6ce8d498b:refs/heads/codex/vantage-4-foundation-overhaul \
    --force-with-lease=refs/heads/codex/vantage-ai-editable:566af9599f95590da989ab013a806e87828db2f3 \
    20246f3090bd4830eb52aa8f501bf40bd29dd186:refs/heads/codex/vantage-ai-editable \
    --force-with-lease=refs/heads/codex/vantage-enterprise-api:0f91b7fa65504b7a8570a8a9afe2894f973336d5 \
    db2cd27b531bcb92fd8f1b9702c6f85c9d914f9d:refs/heads/codex/vantage-enterprise-api \
    --force-with-lease=refs/heads/codex/vantage-genai-mil-integration:b8ab5f57544347862b5bc0bc09af49c10a85d743 \
    600a6980de5e9ba5aa5455d2bb7f4ca1e87f511b:refs/heads/codex/vantage-genai-mil-integration \
    --force-with-lease=refs/heads/codex/vantage-main-release:4b0073e8aeac89cf02cf0419d5856f8c7aa74fb1 \
    :refs/heads/codex/vantage-main-release \
    --force-with-lease=refs/heads/codex/vantage-postgresql-migration-path:b60e42d71e117191ae4e846275155d1b3018ec61 \
    1c6dee28c7b12d367593b9263ac9d1dc368a561f:refs/heads/codex/vantage-postgresql-migration-path \
    --force-with-lease=refs/heads/codex/vantage-security-incidents:79f50a828d8b8753d28f8c4661691ed1a1748ef1 \
    bdfdbcf066a666bcd21837cac7a3307762775064:refs/heads/codex/vantage-security-incidents \
    --force-with-lease=refs/heads/experience/public-site-motion-2026:ec20590fb1e72394199d56435e881bdd4799fead \
    0df2e999854e83cae7e5d7c042189ba26c7d5040:refs/heads/experience/public-site-motion-2026 \
    --force-with-lease=refs/heads/feature/email-login-credentials:65ab9b6199dc9d337e81e64649750bfa9d24c6b2 \
    7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials \
    --force-with-lease=refs/heads/feature/email-login-credentials-2:65ab9b6199dc9d337e81e64649750bfa9d24c6b2 \
    7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-2 \
    --force-with-lease=refs/heads/feature/email-login-credentials-final:65ab9b6199dc9d337e81e64649750bfa9d24c6b2 \
    7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-final \
    --force-with-lease=refs/heads/feature/email-login-credentials-impl:65ab9b6199dc9d337e81e64649750bfa9d24c6b2 \
    7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-impl \
    --force-with-lease=refs/heads/feature/email-login-credentials-use:65ab9b6199dc9d337e81e64649750bfa9d24c6b2 \
    7e50b6b319405b3c3e95055843360446dd19bec7:refs/heads/feature/email-login-credentials-use \
    --force-with-lease=refs/heads/feature/fmra-responsibility-routing:ef1f00b8c01e0cf3288e2aca82795d1dc0f755f0 \
    8003e757137520b5b2c551009dbb0aff54317ee3:refs/heads/feature/fmra-responsibility-routing \
    --force-with-lease=refs/heads/fix/direct-email-delivery:c96ccd1d66b7f435aa325ad4aab8b292bcdc23b8 \
    bebc40fa6a3832235e208602eefcd982976ccae1:refs/heads/fix/direct-email-delivery \
    --force-with-lease=refs/heads/fix/favicon-refresh-2026:3a629382b5ed57a63f0f3a599ff6271c448ba807 \
    9294732d3f2d74b1678086074e2474aef4892613:refs/heads/fix/favicon-refresh-2026 \
    --force-with-lease=refs/heads/fix/vantage-3.6-audit:8d65990f635a34ebd62b8f49d6fc7b69381c291e \
    d7465c3a97319b78dc128a785508559e6389d565:refs/heads/fix/vantage-3.6-audit \
    --force-with-lease=refs/heads/improve/financial-workflow-review-20261119:14bf5b45a5df6b431e2667d753f02404818366e5 \
    5a02f4054fd6bffbcb7b672f2550a0ba36fa009d:refs/heads/improve/financial-workflow-review-20261119 \
    --force-with-lease=refs/heads/login/reference-refresh-2026:a9b73506ee01ef990171d2516933ac6bd5523499 \
    728663846353a23c0e915b35f4b355811c8f2086:refs/heads/login/reference-refresh-2026 \
    --force-with-lease=refs/heads/release/vantage-3.6:f1f49683cd00ac77870819b622168ab107c06a4b \
    5061c90f86c4cd3a4bfd09e9799bee67d7c19b9b:refs/heads/release/vantage-3.6 \
    --force-with-lease=refs/heads/seo-video-growth-2026-09-14:4d51381018ca276a1d197e56d3d5fab865d409af \
    23b815fd3af3d698bab437675feedfa163e4cef8:refs/heads/seo-video-growth-2026-09-14 \
    --force-with-lease=refs/heads/v3.4-phase1-tenancy:5b24e1ab3b27f2f568336d718c1880c690bf0482 \
    c169da5075d23d5aa86493c16beac198cfcf4590:refs/heads/v3.4-phase1-tenancy \
    "--force-with-lease=$STAGE:$STAGED" ":$STAGE"
}

echo "3/4 Pushing (one atomic push; all or nothing)..."
if ! out=$(push 2>&1); then
  grep -v 'atomic push failed' <<<"$out" || true
  if grep -qiE 'refusing to allow .*workflow' <<<"$out"; then
    echo
    echo "GitHub wants one more sign-in, because the history includes files under .github/workflows."
    echo "Copy the code shown below, open https://github.com/login/device in another tab, paste it and authorize,"
    echo "then come back here. Nothing has changed on GitHub yet."
    echo
    env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github.com --git-protocol https --scopes workflow --web
    export GH_PUSH_TOKEN=$(env -u GITHUB_TOKEN -u GH_TOKEN gh auth token --hostname github.com)
    push -c credential.helper= -c 'credential.helper=!f() { echo username=jbbmans; echo "password=$GH_PUSH_TOKEN"; }; f'
  else
    echo "The push was refused and nothing changed on GitHub (\"stale info\" means a branch moved since the rewrite)."
    echo "Paste the lines above into the thread."
    exit 1
  fi
fi

echo "4/4 Checking GitHub against the expected branches..."
git ls-remote origin 'refs/heads/*' 'refs/tags/*' | grep -v '\^{}' | awk '{print $1" "$2}' | LC_ALL=C sort -k2 > /tmp/task58-after.txt
LC_ALL=C sort -k2 > /tmp/task58-expected.txt <<'REFS'
498750aaec39150cca1a86abd47266d5807653af refs/heads/audit/enterprise-api-ui
5f366cb56d1205e150975279af2f36cfd7b7a6d8 refs/heads/audit/security-incidents-ui
92c701b75790a95b6415c39b086975f8a203d6e0 refs/heads/audit/vantage-3-7-overhaul-plan
ae940fa9fb7a7daba6e40a5578da38c6383bf65e refs/heads/audit/wcag-2-2-evidence
9859fe6d1b5614a29dddb8b79092fc2fa8ec3648 refs/heads/brand/corporate-refresh-2026
bd31ad598ee444462d7e2fdfd4349473a9d9ac8c refs/heads/chatgpt-vantage-unified-preview
0f7fefc22f3085cce66d87baea7f85f31a13d736 refs/heads/claude/exciting-goodall-5f7q6e
5d3ec93336214e6b4024f5c4b691739e5b31a68c refs/heads/claude/vantage-restore-enterprise-llq8d8
2af247b71995a262153beb54845239475b222a48 refs/heads/codex/cradle-to-grave-hardening
f17f4c8f0ca46e4b097a32b9a01fec093273556c refs/heads/codex/genai-inline-workflows
48724977aed7871322c29195d451c1c6ce8d498b refs/heads/codex/vantage-4-foundation-overhaul
20246f3090bd4830eb52aa8f501bf40bd29dd186 refs/heads/codex/vantage-ai-editable
db2cd27b531bcb92fd8f1b9702c6f85c9d914f9d refs/heads/codex/vantage-enterprise-api
600a6980de5e9ba5aa5455d2bb7f4ca1e87f511b refs/heads/codex/vantage-genai-mil-integration
1c6dee28c7b12d367593b9263ac9d1dc368a561f refs/heads/codex/vantage-postgresql-migration-path
bdfdbcf066a666bcd21837cac7a3307762775064 refs/heads/codex/vantage-security-incidents
e8f1bc823df3e4e510c96ae136589e5d823cb16c refs/heads/dependabot/docker/node-26-bookworm-slim
6fd6d208925fe0fb096076194f6038ae04b01afb refs/heads/dependabot/github_actions/actions-5cbf378911
0fcfd1a3b3629bda2715f7b6607cc7edb6a6f178 refs/heads/dependabot/npm_and_yarn/film/cross-spawn-7.1.2
2f122b7861949f53ac3edfb36cac7b415fa88dfb refs/heads/dependabot/npm_and_yarn/film/film-0393872dfb
ffa81c67b1ea93f322606f61fdf500d607c87ad4 refs/heads/dependabot/npm_and_yarn/film/terser-5.51.4
de2e98e803f88267138e65ff83d03cf158e5efc1 refs/heads/dependabot/npm_and_yarn/globals-17.12.0
df674030605bfb06cb1996b9a01afb48eda1b754 refs/heads/dependabot/npm_and_yarn/minor-and-patch-788a8bcb64
dc054d413c61caf9a39e348390d824056e43d058 refs/heads/dependabot/npm_and_yarn/multi-edc94a0820
e0e192b5694e45ddf3eb32969e923765a44b83a5 refs/heads/dependabot/npm_and_yarn/tailwindcss-4.3.3
f3b4a09ec1df6484f5c38bec21a7b84683790765 refs/heads/dependabot/npm_and_yarn/types/better-sqlite3-9.6.0
0fcd6aca58058b24e8192666cb8a0a8b93853ce6 refs/heads/dependabot/npm_and_yarn/types/node-26.6.2
0df2e999854e83cae7e5d7c042189ba26c7d5040 refs/heads/experience/public-site-motion-2026
7e50b6b319405b3c3e95055843360446dd19bec7 refs/heads/feature/email-login-credentials
7e50b6b319405b3c3e95055843360446dd19bec7 refs/heads/feature/email-login-credentials-2
7e50b6b319405b3c3e95055843360446dd19bec7 refs/heads/feature/email-login-credentials-final
7e50b6b319405b3c3e95055843360446dd19bec7 refs/heads/feature/email-login-credentials-impl
7e50b6b319405b3c3e95055843360446dd19bec7 refs/heads/feature/email-login-credentials-use
8003e757137520b5b2c551009dbb0aff54317ee3 refs/heads/feature/fmra-responsibility-routing
bebc40fa6a3832235e208602eefcd982976ccae1 refs/heads/fix/direct-email-delivery
9294732d3f2d74b1678086074e2474aef4892613 refs/heads/fix/favicon-refresh-2026
d7465c3a97319b78dc128a785508559e6389d565 refs/heads/fix/vantage-3.6-audit
5a02f4054fd6bffbcb7b672f2550a0ba36fa009d refs/heads/improve/financial-workflow-review-20261119
728663846353a23c0e915b35f4b355811c8f2086 refs/heads/login/reference-refresh-2026
7dc8cad4644cfd47a59c4fad6bd9b49d698bf27e refs/heads/main
5061c90f86c4cd3a4bfd09e9799bee67d7c19b9b refs/heads/release/vantage-3.6
23b815fd3af3d698bab437675feedfa163e4cef8 refs/heads/seo-video-growth-2026-09-14
c169da5075d23d5aa86493c16beac198cfcf4590 refs/heads/v3.4-phase1-tenancy
9135b46826c9fa341c593fc8d0c215844f499f8a refs/tags/v5.0.0
REFS
if diff /tmp/task58-expected.txt /tmp/task58-after.txt; then
  echo "Done: GitHub matches the rewritten history ($(wc -l < /tmp/task58-after.txt) refs)."
else
  echo "GitHub's refs differ from the expected list above. Paste this into the thread."; exit 1
fi
