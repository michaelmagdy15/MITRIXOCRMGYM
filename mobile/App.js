import React, { useState, useEffect, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  StyleSheet,
  Text,
  View,
  SafeAreaView,
  TouchableOpacity,
  BackHandler,
  Platform,
  ActivityIndicator,
  Image,
  ImageBackground,
  Animated,
  Linking,
} from 'react-native';
import { WebView } from 'react-native-webview';
import NetInfo from '@react-native-community/netinfo';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { CameraView, requestCameraPermissionsAsync } from 'expo-camera';
const {
  classifyNavigationRequest,
  getAllowedHostsForTenant,
} = require('./utils/webviewNavigation');

// ─── Configuration ─────────────────────────────────────────────
// Single source of truth: app.config.js reads env vars at build time
// and passes them through Constants.expoConfig.extra.
// Fallback chain: EAS env → config.json (white-label) → STRIKE default.
// STRIKE is the ONLY tenant allowed to fall back to hardcoded defaults — a
// white-label build missing its config is treated as a fatal error so we never
// silently ship one gym's binary pointing at another gym's data.
const PRODUCTION_URL =
  Constants?.expoConfig?.extra?.PRODUCTION_URL || 'https://strike-egy.com/';
const APP_NAME =
  Constants?.expoConfig?.extra?.APP_NAME || 'STRIKE';
const IS_INZAN = Constants?.expoConfig?.extra?.APP_TENANT === 'inzanathletics';
const MEMBER_ALERTS_CHANNEL_ID = 'member-alerts';
const ALLOWED_HOSTS = getAllowedHostsForTenant(
  Constants?.expoConfig?.extra?.APP_TENANT,
  PRODUCTION_URL
);

// Runtime validation: if PRODUCTION_URL is missing or not an https URL, show a
// fatal config error instead of loading the wrong tenant's data.
function isValidProductionUrl(url) {
  if (!url || typeof url !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return false;
  }
  return parsed.protocol === 'https:';
}
const CONFIG_VALID = isValidProductionUrl(PRODUCTION_URL);

// Allowed origin for the WebView: only same-origin (PRODUCTION_URL) navigations
// are permitted. Used by onShouldStartLoadWithRequest and the push deep-link path
// to block dangerous schemes (javascript:, file:, data:) and cross-origin loads.
let ALLOWED_ORIGIN = '';
try {
  ALLOWED_ORIGIN = new URL(PRODUCTION_URL).origin;
} catch (_) {
  // If PRODUCTION_URL is malformed, fall back to a string prefix match on https://
  ALLOWED_ORIGIN = PRODUCTION_URL;
}

/**
 * Returns true if a URL is safe to load inside the CRM WebView.
 * Rejects anything that isn't http(s) and, when an allowed origin is known,
 * anything outside the configured CRM origin (prevents the WebView from being
 * navigated to an attacker-controlled page).
 */
function isSafeWebUrl(url) {
  return classifyNavigationRequest({ url, isTopFrame: true }, ALLOWED_HOSTS) === 'allow' && /^https?:/i.test(String(url || ''));
}

// ─── Notification Handler & Categories ───────────────────────────
// Configure notification behavior for when the app is in the foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// Configure interactive notification categories (action buttons)
Notifications.setNotificationCategoryAsync('class_reminder', [
  {
    identifier: 'confirm',
    buttonTitle: 'Confirm Attendance',
    options: { opensAppToForeground: true },
  },
  {
    identifier: 'cancel',
    buttonTitle: 'Cancel Booking',
    options: { opensAppToForeground: true, isDestructive: true },
  },
]);

Notifications.setNotificationCategoryAsync('task_assignment', [
  {
    identifier: 'view_task',
    buttonTitle: 'View Task',
    options: { opensAppToForeground: true },
  },
  {
    identifier: 'complete_task',
    buttonTitle: 'Mark Complete',
    options: { opensAppToForeground: true },
  },
]);

Notifications.setNotificationCategoryAsync('click_to_call', [
  {
    identifier: 'dial_now',
    buttonTitle: 'Call Now',
    options: { opensAppToForeground: true },
  },
]);

Notifications.setNotificationCategoryAsync('membership_expiring', [
  {
    identifier: 'renew_expiring',
    buttonTitle: 'Renew Membership',
    options: { opensAppToForeground: true },
  },
  {
    identifier: 'view_membership',
    buttonTitle: 'View Plan',
    options: { opensAppToForeground: true },
  },
]);

Notifications.setNotificationCategoryAsync('membership_expired', [
  {
    identifier: 'renew_now',
    buttonTitle: 'Renew Plan',
    options: { opensAppToForeground: true, isDestructive: true },
  },
  {
    identifier: 'view_membership',
    buttonTitle: 'Open App',
    options: { opensAppToForeground: true },
  },
]);

Notifications.setNotificationCategoryAsync('photo_moderation', [
  {
    identifier: 'upload_photo',
    buttonTitle: 'Upload Photo',
    options: { opensAppToForeground: true },
  },
  {
    identifier: 'view_guidelines',
    buttonTitle: 'Guidelines',
    options: { opensAppToForeground: true },
  },
]);

Notifications.setNotificationCategoryAsync('missing_photo', [
  {
    identifier: 'upload_photo',
    buttonTitle: 'Upload Photo',
    options: { opensAppToForeground: true },
  },
]);

/**
 * Safely opens the native OS phone dialer for a validated phone number.
 */
function openNativePhoneDialer(rawPhone) {
  if (!rawPhone || typeof rawPhone !== 'string') return;
  const cleaned = rawPhone.replace(/[^\d+]/g, '');
  if (!/^\+?\d{7,15}$/.test(cleaned)) {
    console.warn('[Dialer] Blocked invalid phone number:', rawPhone);
    return;
  }
  Linking.openURL(`tel:${cleaned}`).catch((err) => {
    console.warn('[Dialer] Failed to open native dialer:', err);
  });
}

// ─── Error Boundary ────────────────────────────────────────────
// Catches render errors and provides a recovery UI instead of white-screen
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary] Uncaught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={styles.safeArea}>
          <StatusBar style="light" backgroundColor={IS_INZAN ? "#000000" : "#0a0a0a"} />
          <View style={styles.offlineContainer}>
            <View style={styles.offlineIconContainer}>
              <Text style={styles.offlineIcon}>⚠️</Text>
            </View>
            <Text style={styles.offlineTitle}>Something went wrong</Text>
            <Text style={styles.offlineMessage}>
              The app encountered an unexpected error. Please restart to continue.
            </Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => this.setState({ hasError: false, error: null })}
            >
              <Text style={styles.retryButtonText}>Restart App</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

// ─── Main App ──────────────────────────────────────────────────
function MainApp() {
  const webViewRef = useRef(null);
  const scanLockRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const pendingNotificationRef = useRef(null);
  const [isConnected, setIsConnected] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [key, setKey] = useState(0);
  const [expoPushToken, setExpoPushToken] = useState('');
  const [hasLoadedSuccessfully, setHasLoadedSuccessfully] = useState(false);
  const [hasFailedToLoad, setHasFailedToLoad] = useState(false);
  const [isNativeScanning, setIsNativeScanning] = useState(false);
  const [savedAuthSession, setSavedAuthSession] = useState(null);

  const dispatchNotificationResponse = (response) => {
    if (!response) return;
    if (!hasLoadedRef.current || !webViewRef.current) {
      pendingNotificationRef.current = response;
      return;
    }

    const actionId = response.actionIdentifier;
    const data = response.notification?.request?.content?.data || {};
    console.log('[Notification] Tapped/Action:', actionId, data);

    if ((data?.type === 'CLICK_TO_CALL' || actionId === 'dial_now') && data?.phoneNumber) {
      openNativePhoneDialer(String(data.phoneNumber));
      return;
    }

    let targetUrl = data?.url ? String(data.url) : null;

    if (actionId === 'confirm' && data?.classId) {
      targetUrl = `/member/classes?action=confirm&id=${data.classId}`;
    } else if (actionId === 'cancel' && data?.classId) {
      targetUrl = `/member/classes?action=cancel&id=${data.classId}`;
    } else if (actionId === 'view_task' && data?.taskId) {
      targetUrl = `/admin/tasks?id=${data.taskId}`;
    } else if (actionId === 'complete_task' && data?.taskId) {
      targetUrl = `/admin/tasks?action=complete&id=${data.taskId}`;
    } else if (
      actionId === 'renew_expiring' ||
      actionId === 'renew_now' ||
      data?.type === 'membership_expiring' ||
      data?.type === 'membership_expired' ||
      data?.type === 'expiry_warning'
    ) {
      targetUrl = targetUrl || '/?tab=profile&subtab=membership';
      webViewRef.current.injectJavaScript(`
        if (typeof window !== 'undefined' && window.dispatchEvent) {
          window.dispatchEvent(new CustomEvent('member:navigate-tab', {
            detail: { tab: 'profile', subtab: 'membership', action: 'renew' }
          }));
        }
        true;
      `);
    } else if (
      actionId === 'upload_photo' ||
      actionId === 'view_guidelines' ||
      data?.type === 'photo_moderation' ||
      data?.type === 'missing_photo'
    ) {
      targetUrl = targetUrl || '/?tab=profile&subtab=settings&action=upload_photo';
      webViewRef.current.injectJavaScript(`
        if (typeof window !== 'undefined' && window.dispatchEvent) {
          window.dispatchEvent(new CustomEvent('member:navigate-tab', {
            detail: { tab: 'profile', subtab: 'settings', action: 'upload_photo' }
          }));
        }
        true;
      `);
    }

    if (targetUrl && targetUrl.startsWith('/')) {
      targetUrl = PRODUCTION_URL.replace(/\/$/, '') + targetUrl;
    }

    if (targetUrl && isSafeWebUrl(targetUrl) && webViewRef.current) {
      webViewRef.current.injectJavaScript(
        `window.location.href = ${JSON.stringify(targetUrl)}; true;`
      );
    } else if (targetUrl) {
      console.warn('[Notification] Blocked unsafe deep-link URL:', targetUrl);
    }
  };

  // 1. Push Notification Registration (camera is requested on-demand via bridge)
  useEffect(() => {
    registerForPushNotificationsAsync().then((token) => {
      if (token) {
        setExpoPushToken(token);
      }
    });

    // Check if the app was launched cold from tapping a notification
    Notifications.getLastNotificationResponseAsync()
      .then((initialResponse) => {
        if (initialResponse) {
          dispatchNotificationResponse(initialResponse);
        }
      })
      .catch((err) => console.warn('[Notification] Cold-start response check failed:', err));

    // Listener for when a notification is received while app is running
    const notificationListener = Notifications.addNotificationReceivedListener(
      (notification) => {
        const content = notification.request.content;
        console.log('[Notification] Received:', content.title);
        const data = content.data;
        if (data?.type === 'CLICK_TO_CALL' && data?.phoneNumber) {
          openNativePhoneDialer(String(data.phoneNumber));
        }
      }
    );

    // Listener for when a user taps/interacts with a notification — deep link into CRM
    const responseListener = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        dispatchNotificationResponse(response);
      }
    );

    return () => {
      notificationListener?.remove?.();
      responseListener?.remove?.();
    };
  }, []);

  // Safety timeout so native splash never hangs permanently on slow networks
  useEffect(() => {
    if (!isLoading) return undefined;
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 6500);
    return () => clearTimeout(timer);
  }, [isLoading, key]);

  // 2. Monitor Network Connectivity
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setIsConnected(state.isConnected !== false);
    });
    return () => unsubscribe();
  }, []);

  // 3. Android hardware back button
  useEffect(() => {
    const backAction = () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction
    );

    return () => backHandler.remove();
  }, [canGoBack]);

  // 4. Re-inject push token when it changes
  useEffect(() => {
    if (expoPushToken && webViewRef.current) {
      const safeToken = JSON.stringify(expoPushToken);
      const injectScript = `
        window.expoPushToken = ${safeToken};
        if (window.dispatchEvent) {
          window.dispatchEvent(new CustomEvent('expoPushTokenLoaded', { detail: ${safeToken} }));
        }
        true;
      `;
      webViewRef.current.injectJavaScript(injectScript);
    }
  }, [expoPushToken]);

  // ─── Handlers ──────────────────────────────────────────
  const handleRetry = () => {
    hasLoadedRef.current = false;
    setHasLoadedSuccessfully(false);
    setHasFailedToLoad(false);
    setIsLoading(true);
    NetInfo.fetch().then((state) => {
      setIsConnected(state.isConnected !== false);
      setKey((prevKey) => prevKey + 1);
    });
  };

  /**
   * Native Bridge: handles messages FROM the web CRM via
   * window.ReactNativeWebView.postMessage(JSON.stringify({ type, payload }))
   *
   * This is how CRM dashboard actions trigger native features.
   */
  const handleWebViewMessage = (event) => {
    try {
      const message = JSON.parse(event.nativeEvent.data);

      switch (message.type) {
        case 'REQUEST_CAMERA':
          // On-demand camera permission (Apple compliance: only ask when contextually relevant)
          (async () => {
            const { status } = await requestCameraPermissionsAsync();
            // Notify the web app of the result
            webViewRef.current?.injectJavaScript(
              `window.dispatchEvent(new CustomEvent('nativeCameraPermission', { detail: ${JSON.stringify(status)} })); true;`
            );
          })();
          break;

        case 'START_SCANNER':
          // Request permissions and open native scanner
          (async () => {
            const { status } = await requestCameraPermissionsAsync();
            if (status === 'granted') {
              scanLockRef.current = false;
              setIsNativeScanning(true);
            } else {
              // Notify web that we couldn't start scanner
              webViewRef.current?.injectJavaScript(
                `window.dispatchEvent(new CustomEvent('nativeCameraPermission', { detail: 'denied' })); true;`
              );
            }
          })();
          break;

        case 'STOP_SCANNER':
          scanLockRef.current = false;
          setIsNativeScanning(false);
          break;

        case 'DIAL_PHONE':
          if (message.payload?.phoneNumber) {
            openNativePhoneDialer(String(message.payload.phoneNumber));
          }
          break;

        case 'NAVIGATE':
          // Navigate WebView to a specific URL (only same-origin https allowed)
          if (message.payload?.url && isSafeWebUrl(String(message.payload.url))) {
            webViewRef.current?.injectJavaScript(
              `window.location.href = ${JSON.stringify(String(message.payload.url))}; true;`
            );
          } else if (message.payload?.url) {
            console.warn('[Bridge] Blocked unsafe NAVIGATE url:', message.payload.url);
          }
          break;

        case 'REFRESH':
          // Force full WebView reload (e.g., after major CRM data changes)
          hasLoadedRef.current = false;
          setHasLoadedSuccessfully(false);
          setIsLoading(true);
          setKey((prev) => prev + 1);
          break;

        case 'SAVE_AUTH_SESSION':
          if (message.payload && typeof message.payload === 'object') {
            setSavedAuthSession(message.payload);
          }
          break;

        case 'CLEAR_AUTH_SESSION':
          setSavedAuthSession(null);
          break;

        case 'HAPTIC':
          // Future: trigger native haptic feedback
          break;

        case 'LOG':
          console.log('[WebView]', message.payload);
          break;

        default:
          console.log('[Bridge] Unknown message type:', message.type);
      }
    } catch (e) {
      // Non-JSON messages are ignored (e.g., third-party scripts)
      console.warn('[Bridge] Invalid message:', e.message);
    }
  };

  // Script injected before first paint — makes push token and saved auth session globally accessible and locks mobile zoom
  const runBeforeFirstPaint = `
    window.expoPushToken = ${JSON.stringify(expoPushToken)};
    ${savedAuthSession ? `window.__nativeSavedAuth = ${JSON.stringify(savedAuthSession)}; try { localStorage.setItem('mitrixo_mobile_saved_auth_v1', ${JSON.stringify(JSON.stringify(savedAuthSession))}); } catch(e) {}` : ''}
    (function() {
      var meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'viewport';
        document.head.appendChild(meta);
      }
      meta.content = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no, shrink-to-fit=no, viewport-fit=cover';
      document.addEventListener('gesturestart', function(e) { e.preventDefault(); }, { passive: false });
      document.addEventListener('gesturechange', function(e) { e.preventDefault(); }, { passive: false });
      document.addEventListener('gestureend', function(e) { e.preventDefault(); }, { passive: false });
    })();
    true;
  `;

  // ─── Fatal Config Error Screen ─────────────────────────
  // Rendered when PRODUCTION_URL is missing/invalid at runtime. Prevents the app
  // from silently loading the wrong tenant's data (e.g. a white-label build that
  // shipped without its config would otherwise fall back to STRIKE).
  if (!CONFIG_VALID) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" backgroundColor={IS_INZAN ? "#000000" : "#0a0a0a"} />
        <View style={styles.offlineContainer}>
          <View style={styles.offlineIconContainer}>
            <Text style={styles.offlineIcon}>⚙️</Text>
          </View>
          <Text style={styles.offlineTitle}>Configuration Error</Text>
          <Text style={styles.offlineMessage}>
            {APP_NAME ? `${APP_NAME} ` : 'This app '}could not start because its
            server configuration is missing or invalid. Please reinstall or
            contact support.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Offline Full Screen ──────────────────────────────
  // If the WebView attempted to load the PWA (which includes the SW cache)
  // but failed (no cache, no internet), show the offline blocker.
  if (hasFailedToLoad && !hasLoadedSuccessfully) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style={IS_INZAN ? "light" : "dark"} backgroundColor={IS_INZAN ? "#000000" : "#FFFFFF"} />
        <View style={styles.offlineContainer}>
          <View style={styles.offlineIconContainer}>
            <Text style={styles.offlineIcon}>⚡</Text>
          </View>
          <Text style={styles.offlineTitle}>Connection Interrupted</Text>
          <Text style={styles.offlineMessage}>
            Please check your internet connection and try again to access the CRM.
          </Text>
          <TouchableOpacity style={styles.retryButton} onPress={handleRetry}>
            <Text style={styles.retryButtonText}>Retry Connection</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Offline Banner ──────────────────────────────────
  const renderOfflineBanner = () => {
    if (isConnected) return null;
    return (
      <View style={styles.offlineBanner}>
        <Text style={styles.offlineBannerText}>⚡ Offline Mode — Showing cached data</Text>
      </View>
    );
  };

  // ─── Main Render ─────────────────────────────────────
  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style={IS_INZAN ? "light" : "dark"} backgroundColor={IS_INZAN ? "#000000" : "#FFFFFF"} />
      <View style={styles.container}>
        <WebView
          key={key}
          ref={webViewRef}
          source={{ uri: PRODUCTION_URL }}
          style={styles.webview}

          // Use default browser caching (LOAD_DEFAULT): normal HTTP cache-control semantics.
          // Previously used "LOAD_CACHE_ELSE_NETWORK", which preferred stale cache over the
          // network — after every server deploy, existing installs kept showing old JS/HTML
          // until the cache expired (the cause of the "empty states after deploy" bug).
          // For an always-online CRM, honoring server cache headers is correct.

          // Native performance and UX enhancements
          bounces={false}
          decelerationRate="normal"
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          // Note: scalesPageToFit removed — deprecated and no-op in modern RN WebView.
          // Control scaling via <meta name="viewport"> in your web app instead.
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}

          // Technical WebView configurations (including persistent cookie & DOM storage on iOS/Android)
          javaScriptEnabled={true}
          domStorageEnabled={true}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
          incognito={false}
          allowsInlineMediaPlayback={true}
          mediaPlaybackRequiresUserAction={false}

          // Security: only allow HTTPS origins (blocks file://, data://, javascript:// schemes)
          originWhitelist={['https://*']}

          // Actually enforce navigation safety while allowing legitimate WKWebView
          // internal frames (about:blank, blob:) and trusted embeds (Firebase Auth, YouTube)
          // without hijacking the user out to Safari.
          onShouldStartLoadWithRequest={(request) => {
            const url = request?.url || '';
            const verdict = classifyNavigationRequest(request, ALLOWED_HOSTS);
            if (verdict === 'allow') {
              return true;
            }
            if (verdict === 'external') {
              if (/^tel:/i.test(url)) {
                openNativePhoneDialer(url.replace(/^tel:/i, ''));
              } else {
                Linking.openURL(url).catch((err) =>
                  console.warn('[Linking] Failed to open external url:', err)
                );
              }
              return false;
            }
            return false;
          }}

          // Recover cleanly if iOS terminates the WKWebView content process under memory pressure
          onContentProcessDidTerminate={() => {
            console.warn('[WebView] WKWebView content process terminated — reloading');
            hasLoadedRef.current = false;
            setHasLoadedSuccessfully(false);
            setIsLoading(true);
            setKey((prev) => prev + 1);
          }}

          // Native gestures for iOS (swipe from edge to navigate back/forward)
          allowsBackForwardNavigationGestures={true}

          // Camera access configuration for iOS WebView
          mediaCapturePermissionGrantType="grant"

          // Custom User-Agent suffix for Guideline 4.8 Apple Sign-In compliance
          applicationNameForUserAgent={`${APP_NAME}-Mobile mitrixogymcrmCRM-Mobile`}

          // Handle load errors
          onError={() => {
            setHasFailedToLoad(true);
            if (!hasLoadedSuccessfully) {
              setIsConnected(false);
            }
          }}

          // Inject the push token so the web client can read it
          injectedJavaScriptBeforeContentLoaded={runBeforeFirstPaint}

          // ─── Native Bridge: receive messages from the web CRM ───
          onMessage={handleWebViewMessage}

          // Navigation State Monitor (keep splash only for initial boot load)
          onNavigationStateChange={(navState) => {
            setCanGoBack(navState.canGoBack);
          }}

          onLoadStart={() => {
            if (!hasLoadedRef.current) {
              setIsLoading(true);
            }
          }}
          onLoadEnd={() => {
            hasLoadedRef.current = true;
            setHasLoadedSuccessfully(true);
            setIsLoading(false);
            if (pendingNotificationRef.current) {
              const queued = pendingNotificationRef.current;
              pendingNotificationRef.current = null;
              dispatchNotificationResponse(queued);
            }
          }}
          onLoad={() => {
            hasLoadedRef.current = true;
            setHasLoadedSuccessfully(true);
            setIsLoading(false);
          }}
        />
        
        {isNativeScanning && (
          <View style={StyleSheet.absoluteFill}>
            <CameraView 
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{
                barcodeTypes: ['qr', 'code128', 'code39', 'ean13', 'ean8'],
              }}
              onBarcodeScanned={({ data }) => {
                if (scanLockRef.current) return;
                scanLockRef.current = true;
                setIsNativeScanning(false);
                // Send back to WebView
                if (webViewRef.current) {
                  webViewRef.current.injectJavaScript(
                    `if (typeof window.handleNativeScan === 'function') { window.handleNativeScan(${JSON.stringify(data)}); } true;`
                  );
                }
              }}
            />
            {/* Close button for scanner */}
            <TouchableOpacity 
              style={styles.closeScannerButton}
              onPress={() => {
                scanLockRef.current = false;
                setIsNativeScanning(false);
              }}
            >
              <Text style={styles.closeScannerText}>Close</Text>
            </TouchableOpacity>
          </View>
        )}

        {!hasLoadedSuccessfully && isLoading && <NativeSplashScreen appName={APP_NAME} />}
        {renderOfflineBanner()}
      </View>
    </SafeAreaView>
  );
}

// ─── Native Splash Screen Component ─────────────────────────────
// Replaces the generic red spinner on iOS/Android start with the
// full-screen branded splash screen matching the web CRM design.
function NativeSplashScreen({ appName }) {
  const isStrike = !appName || (appName || '').toUpperCase().includes('STRIKE');
  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loopAnimation = Animated.loop(
      Animated.sequence([
        Animated.timing(slideAnim, {
          toValue: 1,
          duration: 1600,
          useNativeDriver: true,
        }),
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loopAnimation.start();
    return () => loopAnimation.stop();
  }, [slideAnim]);

  const translateX = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-60, 140],
  });

  const bgSource = isStrike 
    ? require('./assets/strike_slide_outdoor.png') 
    : null;
  const logoSource = isStrike 
    ? require('./assets/strikelogo_white.png') 
    : require('./assets/inzanlogo_white.png');

  const content = (
    <View style={styles.splashOverlay}>
      <View style={styles.splashCenter}>
        <View style={styles.splashGlow} />
        <Image
          source={logoSource}
          style={styles.splashLogo}
          resizeMode="contain"
        />
      </View>

      <View style={styles.splashFooter}>
        <View style={styles.splashBarTrack}>
          <Animated.View
            style={[
              styles.splashBarFill,
              {
                transform: [{ translateX }],
              },
            ]}
          />
        </View>
        <Text style={styles.splashTagline}>
          {isStrike ? 'STRIKE BOXING CLUB' : (appName || 'INZAN ATHLETICS')}
        </Text>
      </View>
    </View>
  );

  return (
    <View style={StyleSheet.absoluteFillObject}>
      <StatusBar style="light" backgroundColor={IS_INZAN ? "#000000" : "#050507"} />
      {bgSource ? (
        <ImageBackground
          source={bgSource}
          style={StyleSheet.absoluteFillObject}
          resizeMode="cover"
        >
          {content}
        </ImageBackground>
      ) : (
        <View style={[StyleSheet.absoluteFillObject, { backgroundColor: IS_INZAN ? '#000000' : '#050507' }]}>
          {content}
        </View>
      )}
    </View>
  );
}

// ─── Root Export with Error Boundary ──────────────────────────
export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}

// ─── Push Token Registration ─────────────────────────────────
async function registerForPushNotificationsAsync() {
  let token;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(MEMBER_ALERTS_CHANNEL_ID, {
      name: 'Member alerts',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });

    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }

  if (Device.isDevice) {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.log('[Push] Permission not granted for push notifications');
      return '';
    }

    try {
      // Get the Expo Push Token using the project ID
      const projectId = Constants?.expoConfig?.extra?.eas?.projectId;
      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      console.log('[Push] Token:', token);
    } catch (error) {
      console.log('[Push] Error fetching token:', error);
    }
  } else {
    console.log('[Push] Must use physical device for Push Notifications');
  }

  return token;
}

// ─── Styles ──────────────────────────────────────────────────
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: IS_INZAN ? '#000000' : '#FFFFFF',
  },
  container: {
    flex: 1,
    backgroundColor: IS_INZAN ? '#000000' : '#FFFFFF',
  },
  webview: {
    flex: 1,
    backgroundColor: IS_INZAN ? '#000000' : '#FFFFFF',
  },

  offlineContainer: {
    flex: 1,
    backgroundColor: IS_INZAN ? '#000000' : '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
  },
  offlineIconContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: IS_INZAN ? '#1a1a1a' : '#1f1f22',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#3f3f46',
  },
  offlineIcon: {
    fontSize: 36,
  },
  offlineTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 10,
    textAlign: 'center',
  },
  offlineMessage: {
    color: '#a1a1aa',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 30,
  },
  retryButton: {
    backgroundColor: '#ffffff',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#000000',
    fontWeight: 'bold',
    fontSize: 15,
  },
  offlineBanner: {
    backgroundColor: IS_INZAN ? '#2b2b2b' : '#C20E1A',
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  offlineBannerText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  loadingContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: IS_INZAN ? '#000000' : '#070709',
  },
  loadingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  loadingAppTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },
  closeScannerButton: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 64 : 40,
    right: 20,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  closeScannerText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 16,
  },
  splashOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: IS_INZAN ? 'rgba(0, 0, 0, 0.72)' : 'rgba(5, 5, 7, 0.72)',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'ios' ? 70 : 40,
    paddingBottom: Platform.OS === 'ios' ? 50 : 36,
    paddingHorizontal: 24,
  },
  splashCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    width: '100%',
  },
  splashGlow: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: IS_INZAN ? '#2b2b2b' : 'rgba(225, 29, 72, 0.28)',
  },
  splashLogo: {
    width: 210,
    height: 90,
    maxWidth: '75%',
  },
  splashFooter: {
    alignItems: 'center',
    gap: 14,
    width: '100%',
  },
  splashBarTrack: {
    width: 130,
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 999,
    overflow: 'hidden',
    position: 'relative',
  },
  splashBarFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 50,
    backgroundColor: IS_INZAN ? '#ffffff' : '#E11D48',
    borderRadius: 999,
  },
  splashTagline: {
    color: 'rgba(255, 255, 255, 0.65)',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 4,
    textTransform: 'uppercase',
  },
});
