"""Exercise the actual file:// app, file inputs, source links and JSON download."""
import json
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'evidence'


def verify():
    OUT.mkdir(exist_ok=True)
    checks, errors, requests = [], [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'), args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1280, 'height': 640}, accept_downloads=True)
        try:
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('request', lambda r: requests.append(r.url))
            page.goto((ROOT / 'index.html').as_uri())
            expect(page.locator('#command-count')).to_have_text('—')
            page.click('#load-example')
            expect(page.locator('#command-count')).to_have_text('9')
            expect(page.locator('#wait-count')).to_have_text('3')
            expect(page.locator('.trace-node')).to_have_count(9)
            checks.append('file:// startup and actual example parse: 9 commands, 3 waits')

            page.click('#waits-only')
            expect(page.locator('.trace-node')).to_have_count(3)
            page.click('.trace-node[data-command="waitfor"][data-path="/dev/con1"]')
            expect(page.locator('#source-code .selected')).to_have_text('12    waitfor /dev/con1 3.0')
            expect(page.locator('#node-detail')).to_contain_text('3.0 s (explicit)')
            page.screenshot(path=str(OUT / 'startup-trace.png'))
            checks.append('wait filter selects original physical source line 12 and explicit timeout')

            page.click('#load-revision')
            expect(page.locator('#diff-summary')).to_have_text('3 added · 3 removed')
            expect(page.locator('.diff-row.removed')).to_have_count(3)
            expect(page.locator('.diff-row.added')).to_have_count(3)
            page.screenshot(path=str(OUT / 'version-diff.png'))
            page.locator('.diff-row.added').filter(has_text='waitfor').locator('button').click()
            expect(page.locator('#source-code .selected')).to_have_text('12    waitfor /dev/con1 1.0')
            expect(page.locator('#source-title')).to_have_text('demo-revision.build')
            checks.append('semantic diff and comparison-side source link show the new 1.0 s timeout')

            page.click('#report-tab')
            with page.expect_download() as info:
                page.click('#export-report')
            downloaded = info.value
            downloaded.save_as(OUT / 'example-report.json')
            report = json.loads((OUT / 'example-report.json').read_text())
            assert report['summary']['waits'] == 3
            assert report['comparison']['added'] == report['comparison']['removed'] == 3
            assert 'waitfor /dev/con1 1.0' in report['comparison']['afterSource']
            assert 'No QNX target' in report['limitation']
            checks.append('real browser download contains analysis, both sources, limits and comparison')

            # Upload arbitrary text through real file inputs, not the example loader.
            imported = '[+script] .custom = {\n# user input\nworker "<img src=x>" &\nwaitfor /custom 4.5\n}\n'
            page.set_input_files('#file-input', {'name': 'custom.build', 'mimeType': 'text/plain', 'buffer': imported.encode()})
            expect(page.locator('#command-count')).to_have_text('2')
            expect(page.locator('#wait-count')).to_have_text('1')
            expect(page.locator('#diff-tab')).to_be_disabled()
            assert page.locator('img').count() == 0
            expect(page.locator('#source-code')).to_contain_text('<img src=x>')
            changed = imported.replace('4.5', '1.5')
            page.set_input_files('#comparison-input', {'name': 'custom-new.build', 'mimeType': 'text/plain', 'buffer': changed.encode()})
            expect(page.locator('#diff-summary')).to_have_text('1 added · 1 removed')
            checks.append('both file imports parse new content; loading original clears stale comparison; source renders as text')

            original = '[+script] .startup = {\ndriver &\nwaitfor /dev/ready 3.0\n}\n'
            commented = original.replace('driver &', 'driver & # starts driver (background)')
            page.set_input_files('#file-input', {'name': 'driver.build', 'mimeType': 'text/plain', 'buffer': original.encode()})
            page.set_input_files('#comparison-input', {'name': 'driver-comment.build', 'mimeType': 'text/plain', 'buffer': commented.encode()})
            expect(page.locator('#diff-summary')).to_have_text('0 added · 0 removed')
            expect(page.locator('.diff-row.unchanged')).to_have_count(2)
            expect(page.locator('#diagnostics')).to_be_hidden()
            page.locator('.diff-row.unchanged').filter(has_text='driver').locator('button').click()
            expect(page.locator('#source-code .selected')).to_contain_text('driver & # starts driver (background)')
            page.click('#report-tab')
            comment_report = json.loads(page.locator('#report-preview').inner_text())
            candidate_nodes = [c['after'] for c in comment_report['comparison']['changes']]
            assert candidate_nodes[0]['background'] is True
            assert candidate_nodes[1]['wait']['path'] == '/dev/ready'
            assert candidate_nodes[1]['wait']['seconds'] == 3
            assert candidate_nodes[1]['line'] == 3
            checks.append('comment-only comparison keeps 2 commands, background launch, line 3 wait and original comment text; no false diff')

            page.set_input_files('#file-input', {'name': 'external.build', 'mimeType': 'text/plain', 'buffer': b'[+script] .s = missing.script\n'})
            expect(page.locator('#coverage')).to_have_text('PARTIAL ANALYSIS')
            expect(page.locator('#diagnostics')).to_contain_text('External script')
            page.click('#help-button')
            expect(page.locator('#help')).to_be_visible()
            page.click('#help .close')
            checks.append('unresolved input is visible and syntax dialog opens/closes')

            page.set_viewport_size({'width': 390, 'height': 844})
            page.click('#load-example')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(OUT / 'mobile.png'), full_page=True)
            checks.append('390 px viewport has no horizontal page overflow')
            assert not errors, errors
            assert not [url for url in requests if url.startswith(('https:', 'http:'))], requests
            checks.append('no browser JavaScript errors or HTTP requests during app use')
        finally:
            context.close()
            browser.close()
    result = {'passed': True, 'checks': checks, 'browser_errors': errors, 'browser_closed': True}
    (OUT / 'browser-checks.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    verify()
