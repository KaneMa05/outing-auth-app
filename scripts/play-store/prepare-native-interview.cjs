'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const option=(name,fallback)=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3)||fallback;
const base=path.resolve(option('base',path.join(root,'.tmp/play-android'))),target=path.resolve(option('target',path.join(root,'.tmp/play-android-native')));
const synchronizedTest=process.argv.includes('--test-sync');
const publicReview=process.argv.includes('--public-review');
if(publicReview&&synchronizedTest)throw Error('Choose either QA portal or public-code review');
const versionCode=option('version-code','2'),versionName=option('version-name','1.1.0');
if(!/^[1-9][0-9]{0,8}$/.test(versionCode)||!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(versionName))throw Error('Invalid local Android version');
if(!fs.existsSync(path.join(base,'app/src/main/AndroidManifest.xml')))throw Error('Generate the existing TWA Android project first.');
fs.cpSync(base,target,{recursive:true,filter:p=>!['build','.gradle','.git'].includes(path.basename(p))});
fs.cpSync(path.join(root,'native/android/interview'),path.join(target,'interview'),{recursive:true});
fs.writeFileSync(path.join(target,'interview/src/debug/assets/interview-live-quota.js'),fs.readFileSync(path.join(root,'client/interview-live-quota.js'),'utf8').replaceAll('export function ','function '));
// Optional local USB test bridge. Contains a loopback token, never a Gemini API key.
const localBridge=path.join(root,'.tmp/interview-free-api',process.argv.includes('--device-bridge')?'bridge-device.json':'bridge.json');
if(process.argv.includes('--device-bridge')&&!fs.existsSync(localBridge))throw Error('Prepare the local Wi-Fi device bridge first.');
if(fs.existsSync(localBridge)){
 const assets=path.join(target,'interview/src/debug/assets');fs.mkdirSync(assets,{recursive:true});
 fs.copyFileSync(localBridge,path.join(assets,'interview-local-bridge.json'));
}
const edit=(p,fn)=>{const file=path.join(target,p);fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8')));};
edit('settings.gradle',s=>s+"\ninclude ':interview'\n");
edit('build.gradle',s=>s.replaceAll('jcenter()','mavenCentral()'));
edit('app/build.gradle',s=>s.replace("launchUrl: '/index.html#home'","launchUrl: '/index.html?nativeInterview=2&nativePractice=1#home'")
 .replace(/versionCode\s+\d+/,`versionCode ${versionCode}`).replace(/versionName\s+"[^"]+"/,`versionName "${versionName}"`)
 .replace('buildTypes {',"signingConfigs { debug { storeFile file('../debug.keystore') } }\n    buildTypes {\n        debug { applicationIdSuffix '.nativepreview'; versionNameSuffix '-native-preview' }")
 .replace('dependencies {',"dependencies {\n    implementation project(':interview')"));
if(publicReview){
 fs.mkdirSync(path.join(target,'interview/src/empty'),{recursive:true});
 fs.writeFileSync(path.join(target,'interview/src/empty/AndroidManifest.xml'),'<manifest xmlns:android="http://schemas.android.com/apk/res/android"/>');
 fs.appendFileSync(path.join(target,'interview/build.gradle'),"\nandroid { sourceSets { debug { java.setSrcDirs([]); res.setSrcDirs([]); assets.setSrcDirs([]); manifest.srcFile 'src/empty/AndroidManifest.xml' } } }\n");
 edit('app/build.gradle',s=>s.replace("applicationIdSuffix '.nativepreview'; versionNameSuffix '-native-preview'","applicationIdSuffix '.nativebeta'; versionNameSuffix '-public-review'; resValue 'string', 'launchUrl', 'https://outing-auth-app.vercel.app/index.html?nativeInterview=2&nativePractice=1&nativePracticePackage=com.ronpark.study.nativebeta#home'"));
 fs.appendFileSync(path.join(target,'app/build.gradle'),"\nandroid { buildTypes { productionReview { initWith release; matchingFallbacks = ['release']; applicationIdSuffix '.nativebeta'; versionNameSuffix '-public-review'; signingConfig signingConfigs.debug; resValue 'string', 'appName', '론박스터디 배포검토'; resValue 'string', 'launcherName', '론박스터디 배포검토'; resValue 'string', 'launchUrl', 'https://outing-auth-app.vercel.app/index.html?nativeInterview=2&nativePractice=1&nativePracticePackage=com.ronpark.study.nativebeta#home' } } }\n");
}
if(synchronizedTest){
 require('./prepare-test-question-audio.cjs').prepareTestQuestionAudio(root,target);
 edit('app/build.gradle',s=>s.replace("versionNameSuffix '-native-preview'","versionNameSuffix '-android-live-validation'").replace('defaultConfig {','defaultConfig {\n        testInstrumentationRunner "com.ronpark.interview.test.InterviewSyncInstrumentation"').replace('dependencies {',"dependencies {\n    androidTestImplementation 'io.github.webrtc-sdk:android:150.7871.01'"));
 const debug=path.join(target,'app/src/debug');fs.mkdirSync(debug,{recursive:true});
 fs.writeFileSync(path.join(debug,'AndroidManifest.xml'),'<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools"><application android:label="론박스터디 테스트앱" tools:replace="android:label"><activity android:name="com.ronpark.study.LauncherActivity" android:enabled="false" tools:replace="android:enabled" /></application></manifest>\n');
 fs.cpSync(path.join(root,'native/android/sync-tests'),path.join(target,'app/src/androidTest/java'),{recursive:true});
}
fs.writeFileSync(path.join(target,'local.properties'),'sdk.dir='+path.resolve(option('sdk',path.join(root,'.tmp/play-tools/android-sdk'))).replaceAll('\\','/')+'\n');
// A local debug-only key; never use the Play upload/release keystore for previews.
const debugKey=path.join(target,'debug.keystore');
const existingDebugKey=option('debug-key','');
if(existingDebugKey){if(!fs.existsSync(existingDebugKey))throw Error('The requested existing Debug key is missing.');if(path.resolve(existingDebugKey)!==path.resolve(debugKey))fs.copyFileSync(existingDebugKey,debugKey);}
if(!fs.existsSync(debugKey)){
 const javaHome=process.env.JAVA_HOME||path.join(root,'.tmp/play-tools/jdk/jdk-17.0.20.1+1');
 require('node:child_process').execFileSync(path.join(javaHome,'bin/keytool.exe'),['-genkeypair','-keystore',debugKey,'-storepass','android','-alias','androiddebugkey','-keypass','android','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=Android Debug,O=Android,C=US'],{stdio:'pipe'});
}
console.log('Prepared isolated hybrid Android project: '+target+'\nExisting TWA launcher retained; native interview Activity added. Debug key only; no release signing or publishing.');
