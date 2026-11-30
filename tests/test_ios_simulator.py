import importlib.util
import pathlib
import subprocess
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


if __name__ == '__main__':
    unittest.main()
