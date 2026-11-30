import importlib.util
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('selector', pathlib.Path(__file__).parents[1] / 'scripts/ios/select-simulator.py')
selector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selector)
warm_spec = importlib.util.spec_from_file_location('warmer', pathlib.Path(__file__).parents[1] / 'scripts/ios/prepare-simulator.py')
warmer = importlib.util.module_from_spec(warm_spec)
warm_spec.loader.exec_module(warmer)


class SimulatorSelectionTests(unittest.TestCase):
    def test_uses_installed_iphone_and_skips_unavailable_ipad_tv_and_old_ios(self):
        old = '11111111-1111-1111-1111-111111111111'
        current = '22222222-2222-2222-2222-222222222222'
        devices = {'devices': {
            'com.apple.CoreSimulator.SimRuntime.iOS-18-5': [{'name': 'iPhone 16', 'isAvailable': True, 'udid': old}],
            'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [
                {'name': 'iPhone 17', 'isAvailable': True, 'udid': current},
                {'name': 'iPhone 17 Pro', 'isAvailable': False, 'udid': old},
                {'name': 'iPad Pro', 'isAvailable': True, 'udid': old}],
            'com.apple.CoreSimulator.SimRuntime.tvOS-99-0': [{'name': 'iPhone invalid', 'isAvailable': True, 'udid': old}]
        }}
        self.assertEqual(selector.select_device(devices), current)
        for invalid in [{}, {'devices': {'com.apple.CoreSimulator.SimRuntime.iOS-15-0': [{'name': 'iPhone', 'isAvailable': True, 'udid': old}]}},
                        {'devices': {'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [{'name': 'iPhone', 'isAvailable': True, 'udid': 'invalid; shell text'}]}}]:
            with self.assertRaises(ValueError):
                selector.select_device(invalid)

    def test_explicit_installed_runtime_and_device_never_fall_back_or_download(self):
        wanted = '11111111-1111-4111-8111-111111111111'
        newer = '22222222-2222-4222-8222-222222222222'
        inventory = {'devices': {
            'com.apple.CoreSimulator.SimRuntime.iOS-18-6': [{'name': 'iPhone 16', 'isAvailable': True, 'udid': wanted}],
            'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [{'name': 'iPhone SE (3rd generation)', 'isAvailable': True, 'udid': newer}]
        }}
        self.assertEqual(selector.select_device(inventory), newer)
        self.assertEqual(selector.select_device(inventory, '18.6', 'iPhone 16'), wanted)
        for os_version, name in [('18.5', 'iPhone 16'), ('18.6', 'iPhone 17'), ('18;echo', 'iPhone 16')]:
            with self.assertRaises(ValueError):
                selector.select_device(inventory, os_version, name)

    def test_graphical_warmup_is_bounded_and_boot_failure_cannot_report_ready(self):
        calls = []
        def run(command, **kwargs):
            calls.append((command, kwargs))
            if 'bootstatus' in command:
                raise subprocess.TimeoutExpired(command, kwargs['timeout'])
            return subprocess.CompletedProcess(command, 0, stdout='')
        with patch.object(warmer.subprocess, 'run', side_effect=run), patch.dict(warmer.os.environ, {'DEVELOPER_DIR': '/Applications/Xcode_26.3.app/Contents/Developer'}):
            with self.assertRaises(subprocess.TimeoutExpired):
                warmer.warm_device('11111111-1111-4111-8111-111111111111', pathlib.Path('not-created.png'), timeout=3)
        self.assertEqual(calls[0][0][:3], ['open', '-a', '/Applications/Xcode_26.3.app/Contents/Developer/Applications/Simulator.app'])
        self.assertTrue(all(0 < kwargs['timeout'] <= 3 for _, kwargs in calls))
        self.assertFalse(any('screenshot' in command for command, _ in calls))

    def test_diagnostic_capture_timeout_does_not_block_actual_xctest_after_boot(self):
        for image_written in (False, True):
            with self.subTest(image_written=image_written), tempfile.TemporaryDirectory() as folder:
                screenshot = pathlib.Path(folder) / 'diagnostic.png'
                calls = []
                image = b'\x89PNG\r\n\x1a\nsynthetic-retained-diagnostic'
                def run(command, **kwargs):
                    calls.append((command, kwargs))
                    if 'screenshot' in command:
                        if image_written:
                            screenshot.write_bytes(image)
                        raise subprocess.TimeoutExpired(command, kwargs['timeout'])
                    return subprocess.CompletedProcess(command, 0, stdout='')
                with patch.object(warmer.subprocess, 'run', side_effect=run), patch('builtins.print') as output:
                    warmer.warm_device('11111111-1111-4111-8111-111111111111', screenshot)
                self.assertTrue(any('bootstatus' in command for command, _ in calls))
                capture = [(command, kwargs) for command, kwargs in calls if 'screenshot' in command]
                self.assertEqual(len(capture), 1)
                self.assertLessEqual(capture[0][1]['timeout'], 20)
                self.assertTrue(any('Diagnostic simulator screenshot was not completed' in str(call) for call in output.call_args_list))
                if image_written:
                    self.assertEqual(screenshot.read_bytes(), image)

    def test_boot_nonzero_and_exhausted_boot_budget_are_still_fatal(self):
        def failed_boot(command, **kwargs):
            return subprocess.CompletedProcess(command, 1 if 'bootstatus' in command else 0, stdout='')
        with patch.object(warmer.subprocess, 'run', side_effect=failed_boot), patch('builtins.print'):
            with self.assertRaises(RuntimeError):
                warmer.warm_device('11111111-1111-4111-8111-111111111111', pathlib.Path('not-created.png'))
        with patch.object(warmer.time, 'monotonic', side_effect=[0, 0, 4]), patch.object(warmer.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, stdout='')), patch('builtins.print'):
            with self.assertRaises(TimeoutError):
                warmer.warm_device('11111111-1111-4111-8111-111111111111', pathlib.Path('not-created.png'), timeout=3)

    def test_diagnostic_capture_nonzero_or_missing_image_warns_without_blocking_xctest(self):
        for exit_code in (0, 1):
            with self.subTest(exit_code=exit_code), tempfile.TemporaryDirectory() as folder:
                def run(command, **kwargs):
                    return subprocess.CompletedProcess(command, exit_code if 'screenshot' in command else 0, stdout='')
                with patch.object(warmer.subprocess, 'run', side_effect=run), patch('builtins.print') as output:
                    warmer.warm_device('11111111-1111-4111-8111-111111111111', pathlib.Path(folder) / 'missing.png')
                self.assertTrue(any('Diagnostic simulator image was not produced' in str(call) for call in output.call_args_list))


if __name__ == '__main__':
    unittest.main()
