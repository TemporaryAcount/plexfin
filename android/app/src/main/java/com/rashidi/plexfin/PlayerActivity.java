package com.rashidi.plexfin;

import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import okhttp3.ConnectionPool;
import okhttp3.Dns;
import okhttp3.OkHttpClient;
import okhttp3.Request;

public class PlayerActivity extends AppCompatActivity {

    public static final String EXTRA_URL = "url";
    public static final String EXTRA_AUTH_HEADER = "authHeader";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SUBTITLE = "subtitle";
    public static final String EXTRA_CODEC_BADGE = "codecBadge";
    public static final String EXTRA_QUALITY_LABEL = "qualityLabel";
    public static final String EXTRA_START_POSITION_SEC = "startPositionSec";
    public static final String EXTRA_PLAYBACK_RATE = "playbackRate";
    public static final String EXTRA_DEFAULT_AUDIO = "defaultAudio";
    public static final String EXTRA_HAS_NEXT_EPISODE = "hasNextEpisode";
    public static final String EXTRA_AUTO_NEXT = "autoNext";

    private static final long HUD_AUTO_HIDE_MS = 3500L;
    private static final long SLIDER_FADE_DELAY_MS = 800L;
    private static final int MAX_RETRIES = 3;
    private static final long RETRY_BACKOFF_MS = 2000L;

    private ExoPlayer player;
    private PlayerView playerView;
    private View bufferingContainer;
    private TextView txtBufferingStatus;
    private View controlsOverlay;
    private TextView txtCurrentTime;
    private TextView txtDuration;
    private SeekBar seekBar;
    private TextView btnPlayPause;
    private TextView btnQuality;
    private TextView btnSpeed;
    private TextView btnAspectRatio;
    private TextView btnUnlockScreen;

    // Vertical swipe HUD views
    private LinearLayout verticalSliderContainer;
    private TextView txtSliderIcon;
    private FrameLayout sliderTrack;
    private View sliderFill;
    private TextView txtSliderPercent;

    private AudioManager audioManager;
    private int maxVolume = 15;
    private float currentBrightness = 0.5f;
    private float floatVolume = 0.5f;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final float[] speedSteps = new float[]{1.0f, 1.25f, 1.5f, 2.0f};
    private int speedIndex = 0;

    private final int[] resizeModes = new int[]{
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_FILL,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM
    };
    private final String[] resizeLabels = new String[]{"Fit", "Fill", "Zoom"};
    private int resizeIndex = 0;

    private boolean isDraggingSeekBar = false;
    private boolean controlsVisible = true;
    private boolean isScreenLocked = false;
    private boolean hasAppliedInitialPrefs = false;
    private long resumePositionMs = 0L;
    private long lastKnownPositionMs = 0L;
    private int retryCount = 0;
    private String defaultAudioPref = "";
    private boolean autoNext = true;

    private Runnable pendingRetryRunnable;

    // Touch gesture tracking
    private int touchSlop;
    private float edgeMarginPx;
    private float touchStartX;
    private float touchStartY;
    private float lastDragY;
    private boolean isVerticalSwiping = false;
    private boolean isLeftSideSwipe = false;
    private boolean ignoreGesture = false;

    private final Runnable hideControlsRunnable = () -> setControlsVisible(false);
    private final Runnable hideUnlockBtnRunnable = () -> {
        if (btnUnlockScreen != null) {
            btnUnlockScreen.animate().alpha(0f).setDuration(250)
                .withEndAction(() -> btnUnlockScreen.setVisibility(View.GONE)).start();
        }
    };
    private final Runnable hideSliderHudRunnable = () -> {
        if (verticalSliderContainer != null) {
            verticalSliderContainer.animate().alpha(0f).setDuration(250)
                .withEndAction(() -> verticalSliderContainer.setVisibility(View.GONE)).start();
        }
    };

    private final Runnable progressUpdateRunnable = new Runnable() {
        @Override
        public void run() {
            updateProgressUi();
            handler.postDelayed(this, 500);
        }
    };

    @OptIn(markerClass = UnstableApi.class)
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_player);
        hideSystemBars();

        touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        edgeMarginPx = 48f * getResources().getDisplayMetrics().density;

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            int curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            floatVolume = curVol / (float) maxVolume;
        }
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        currentBrightness = lp.screenBrightness >= 0f ? lp.screenBrightness : 0.5f;

        playerView = findViewById(R.id.playerView);
        bufferingContainer = findViewById(R.id.bufferingContainer);
        txtBufferingStatus = findViewById(R.id.txtBufferingStatus);
        controlsOverlay = findViewById(R.id.controlsOverlay);
        txtCurrentTime = findViewById(R.id.txtCurrentTime);
        txtDuration = findViewById(R.id.txtDuration);
        seekBar = findViewById(R.id.seekBar);
        btnPlayPause = findViewById(R.id.btnPlayPause);
        btnQuality = findViewById(R.id.btnQuality);
        btnSpeed = findViewById(R.id.btnSpeed);
        btnAspectRatio = findViewById(R.id.btnAspectRatio);
        btnUnlockScreen = findViewById(R.id.btnUnlockScreen);

        verticalSliderContainer = findViewById(R.id.verticalSliderContainer);
        txtSliderIcon = findViewById(R.id.txtSliderIcon);
        sliderTrack = findViewById(R.id.sliderTrack);
        sliderFill = findViewById(R.id.sliderFill);
        txtSliderPercent = findViewById(R.id.txtSliderPercent);

        TextView txtTitle = findViewById(R.id.txtTitle);
        TextView txtSubtitle = findViewById(R.id.txtSubtitle);
        TextView txtCodecBadge = findViewById(R.id.txtCodecBadge);
        TextView btnBack = findViewById(R.id.btnBack);
        TextView btnAudio = findViewById(R.id.btnAudio);
        TextView btnSubtitles = findViewById(R.id.btnSubtitles);
        TextView btnRewind = findViewById(R.id.btnRewind);
        TextView btnForward = findViewById(R.id.btnForward);
        TextView btnScreenLock = findViewById(R.id.btnScreenLock);
        TextView btnNextEpisode = findViewById(R.id.btnNextEpisode);

        Intent intent = getIntent();
        String streamUrl = intent.getStringExtra(EXTRA_URL);
        String authHeader = intent.getStringExtra(EXTRA_AUTH_HEADER);
        String title = intent.getStringExtra(EXTRA_TITLE);
        String subtitle = intent.getStringExtra(EXTRA_SUBTITLE);
        String codecBadge = intent.getStringExtra(EXTRA_CODEC_BADGE);
        String qualityLabel = intent.getStringExtra(EXTRA_QUALITY_LABEL);
        long startSec = intent.getLongExtra(EXTRA_START_POSITION_SEC, 0L);
        float initialRate = intent.getFloatExtra(EXTRA_PLAYBACK_RATE, 1.0f);
        defaultAudioPref = intent.getStringExtra(EXTRA_DEFAULT_AUDIO);
        boolean hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT_EPISODE, false);
        autoNext = intent.getBooleanExtra(EXTRA_AUTO_NEXT, true);

        if (streamUrl == null || streamUrl.trim().isEmpty()) {
            finishWithResult("error", "Missing stream URL");
            return;
        }

        resumePositionMs = Math.max(0L, startSec * 1000L);
        for (int i = 0; i < speedSteps.length; i++) {
            if (Math.abs(speedSteps[i] - initialRate) < 0.05f) {
                speedIndex = i;
                break;
            }
        }
        btnSpeed.setText(formatSpeedLabel(speedSteps[speedIndex]));
        btnQuality.setText(qualityLabel != null && !qualityLabel.isEmpty() ? qualityLabel : "Original");

        txtTitle.setText(title != null ? title : "");
        txtSubtitle.setText(subtitle != null ? subtitle : "");
        if (codecBadge != null && !codecBadge.trim().isEmpty()) {
            txtCodecBadge.setText(codecBadge.trim());
            txtCodecBadge.setVisibility(View.VISIBLE);
        } else {
            txtCodecBadge.setVisibility(View.GONE);
        }
        btnNextEpisode.setVisibility(hasNext ? View.VISIBLE : View.GONE);

        // IPv4-first DNS prevents mobile IPv6 stalls when connecting to Meshnet/LAN IPv4 servers
        Dns ipv4FirstDns = hostname -> {
            List<InetAddress> addresses = Dns.SYSTEM.lookup(hostname);
            List<InetAddress> sorted = new ArrayList<>(addresses.size());
            for (InetAddress addr : addresses) {
                if (addr instanceof Inet4Address) sorted.add(addr);
            }
            for (InetAddress addr : addresses) {
                if (!(addr instanceof Inet4Address)) sorted.add(addr);
            }
            return sorted;
        };

        // Configure OkHttpClient with fast connect timeout, ConnectionPool & retryOnConnectionFailure
        OkHttpClient.Builder okBuilder = new OkHttpClient.Builder()
            .dns(ipv4FirstDns)
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .connectionPool(new ConnectionPool(5, 5, TimeUnit.MINUTES))
            .followRedirects(true)
            .followSslRedirects(true);

        if (authHeader != null && !authHeader.isEmpty()) {
            okBuilder.addInterceptor(chain -> {
                Request original = chain.request();
                Request authed = original.newBuilder()
                    .header("Authorization", authHeader)
                    .build();
                return chain.proceed(authed);
            });
        }

        OkHttpDataSource.Factory okHttpFactory = new OkHttpDataSource.Factory(okBuilder.build())
            .setUserAgent("Plexfin-ExoPlayer/1.0");

        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, okHttpFactory);
        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true);

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(25000, 90000, 1200, 4000)
            .setBackBuffer(15000, true)
            .build();

        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER);

        player = new ExoPlayer.Builder(this, renderersFactory)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory))
            .build();

        playerView.setPlayer(player);
        playerView.setResizeMode(resizeModes[resizeIndex]);
        player.setPlaybackSpeed(speedSteps[speedIndex]);

        MediaItem.Builder mediaItemBuilder = new MediaItem.Builder().setUri(Uri.parse(streamUrl));
        if (streamUrl.contains(".m3u8")) {
            mediaItemBuilder.setMimeType(androidx.media3.common.MimeTypes.APPLICATION_M3U8);
        }
        MediaItem mediaItem = mediaItemBuilder.build();
        if (streamUrl.contains(".m3u8")) {
            HlsMediaSource hlsSource = new HlsMediaSource.Factory(dataSourceFactory)
                .setAllowChunklessPreparation(true)
                .createMediaSource(mediaItem);
            player.setMediaSource(hlsSource);
        } else {
            player.setMediaItem(mediaItem);
        }
        if (resumePositionMs > 5000L) {
            player.seekTo(resumePositionMs);
        }
        player.prepare();
        player.setPlayWhenReady(true);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    bufferingContainer.setVisibility(View.VISIBLE);
                } else if (playbackState == Player.STATE_READY) {
                    retryCount = 0;
                    bufferingContainer.setVisibility(View.GONE);
                    txtBufferingStatus.setVisibility(View.GONE);
                    if (!hasAppliedInitialPrefs) {
                        hasAppliedInitialPrefs = true;
                        applyPreferredAudioTrack();
                    }
                    updateProgressUi();
                    scheduleAutoHide();
                } else if (playbackState == Player.STATE_ENDED) {
                    bufferingContainer.setVisibility(View.GONE);
                    txtBufferingStatus.setVisibility(View.GONE);
                    finishWithResult(hasNext && autoNext ? "next" : "ended", null);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                btnPlayPause.setText(isPlaying ? "❚❚" : "▶");
                if (isPlaying) {
                    scheduleAutoHide();
                } else {
                    handler.removeCallbacks(hideControlsRunnable);
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (retryCount < MAX_RETRIES && player != null) {
                    retryCount++;
                    long pos = Math.max(lastKnownPositionMs, player.getCurrentPosition());
                    lastKnownPositionMs = pos;
                    bufferingContainer.setVisibility(View.VISIBLE);
                    txtBufferingStatus.setText(String.format(Locale.US, "Rebuffering... (%d/%d)", retryCount, MAX_RETRIES));
                    txtBufferingStatus.setVisibility(View.VISIBLE);

                    if (pendingRetryRunnable != null) {
                        handler.removeCallbacks(pendingRetryRunnable);
                    }
                    pendingRetryRunnable = () -> {
                        if (player == null || isFinishing()) return;
                        if (lastKnownPositionMs > 0) {
                            player.seekTo(lastKnownPositionMs);
                        }
                        player.prepare();
                        player.play();
                    };
                    handler.postDelayed(pendingRetryRunnable, RETRY_BACKOFF_MS);
                    return;
                }

                bufferingContainer.setVisibility(View.GONE);
                txtBufferingStatus.setVisibility(View.GONE);
                String msg = error.getMessage() != null ? error.getMessage() : "Playback error";
                Toast.makeText(PlayerActivity.this, msg, Toast.LENGTH_LONG).show();
                finishWithResult("error", msg);
            }
        });

        setupTouchGestures();

        btnBack.setOnClickListener(v -> {
            animateTap(v);
            finishWithResult("close", null);
        });

        btnPlayPause.setOnClickListener(v -> {
            animateTap(v);
            if (player.isPlaying()) {
                player.pause();
            } else {
                player.play();
            }
            scheduleAutoHide();
        });

        btnRewind.setOnClickListener(v -> {
            animateTap(v);
            long target = Math.max(0L, player.getCurrentPosition() - 15000L);
            player.seekTo(target);
            updateProgressUi();
            scheduleAutoHide();
        });

        btnForward.setOnClickListener(v -> {
            animateTap(v);
            long duration = player.getDuration();
            long target = player.getCurrentPosition() + 30000L;
            if (duration != C.TIME_UNSET && target > duration) {
                target = duration;
            }
            player.seekTo(target);
            updateProgressUi();
            scheduleAutoHide();
        });

        btnQuality.setOnClickListener(v -> {
            animateTap(v);
            handler.removeCallbacks(hideControlsRunnable);
            showQualitySelectorDialog();
        });

        btnSpeed.setOnClickListener(v -> {
            animateTap(v);
            speedIndex = (speedIndex + 1) % speedSteps.length;
            float speed = speedSteps[speedIndex];
            player.setPlaybackSpeed(speed);
            btnSpeed.setText(formatSpeedLabel(speed));
            scheduleAutoHide();
        });

        btnAudio.setOnClickListener(v -> {
            animateTap(v);
            handler.removeCallbacks(hideControlsRunnable);
            showTrackSelectorDialog(C.TRACK_TYPE_AUDIO, "Select Audio Track", false);
        });

        btnSubtitles.setOnClickListener(v -> {
            animateTap(v);
            handler.removeCallbacks(hideControlsRunnable);
            showTrackSelectorDialog(C.TRACK_TYPE_TEXT, "Select Subtitles", true);
        });

        btnAspectRatio.setOnClickListener(v -> {
            animateTap(v);
            resizeIndex = (resizeIndex + 1) % resizeModes.length;
            playerView.setResizeMode(resizeModes[resizeIndex]);
            btnAspectRatio.setText(resizeLabels[resizeIndex]);
            scheduleAutoHide();
        });

        btnScreenLock.setOnClickListener(v -> {
            animateTap(v);
            isScreenLocked = true;
            setControlsVisible(false);
            showUnlockButtonTemporarily();
        });

        btnUnlockScreen.setOnClickListener(v -> {
            animateTap(v);
            isScreenLocked = false;
            handler.removeCallbacks(hideUnlockBtnRunnable);
            btnUnlockScreen.setVisibility(View.GONE);
            setControlsVisible(true);
        });

        btnNextEpisode.setOnClickListener(v -> {
            animateTap(v);
            finishWithResult("next", null);
        });

        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser && player != null) {
                    long duration = player.getDuration();
                    if (duration != C.TIME_UNSET && duration > 0) {
                        long previewMs = (duration * progress) / 1000L;
                        txtCurrentTime.setText(formatTime(previewMs));
                    }
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar bar) {
                isDraggingSeekBar = true;
                handler.removeCallbacks(hideControlsRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar bar) {
                isDraggingSeekBar = false;
                if (player != null) {
                    long duration = player.getDuration();
                    if (duration != C.TIME_UNSET && duration > 0) {
                        long targetMs = (duration * bar.getProgress()) / 1000L;
                        player.seekTo(targetMs);
                    }
                }
                scheduleAutoHide();
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (isScreenLocked) {
                    showUnlockButtonTemporarily();
                    return;
                }
                finishWithResult("close", null);
            }
        });

        handler.post(progressUpdateRunnable);
    }

    private void setupTouchGestures() {
        GestureDetector tapDetector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(@NonNull MotionEvent e) {
                if (isScreenLocked) {
                    showUnlockButtonTemporarily();
                } else {
                    toggleControls();
                }
                return true;
            }
        });

        View.OnTouchListener swipeTouchListener = (v, event) -> {
            tapDetector.onTouchEvent(event);

            if (isScreenLocked) {
                return true;
            }

            int width = v.getWidth();
            int height = v.getHeight();
            if (width <= 0 || height <= 0) return true;

            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    touchStartX = event.getX();
                    touchStartY = event.getY();
                    lastDragY = touchStartY;
                    isVerticalSwiping = false;
                    // Ignore edge swipes near top/bottom system bars (48dp margin)
                    ignoreGesture = touchStartY < edgeMarginPx || touchStartY > (height - edgeMarginPx);
                    isLeftSideSwipe = touchStartX < (width / 2f);
                    break;

                case MotionEvent.ACTION_MOVE:
                    if (ignoreGesture) break;
                    float dx = Math.abs(event.getX() - touchStartX);
                    float dy = Math.abs(event.getY() - touchStartY);
                    if (!isVerticalSwiping && dy > touchSlop && dy > dx * 1.2f) {
                        isVerticalSwiping = true;
                        lastDragY = event.getY();
                        handler.removeCallbacks(hideSliderHudRunnable);
                    }
                    if (isVerticalSwiping) {
                        float stepDeltaY = lastDragY - event.getY();
                        lastDragY = event.getY();
                        float ratioDelta = stepDeltaY / (height * 0.65f);
                        if (isLeftSideSwipe) {
                            adjustBrightness(ratioDelta);
                        } else {
                            adjustVolume(ratioDelta);
                        }
                    }
                    break;

                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    if (isVerticalSwiping) {
                        isVerticalSwiping = false;
                        handler.removeCallbacks(hideSliderHudRunnable);
                        handler.postDelayed(hideSliderHudRunnable, SLIDER_FADE_DELAY_MS);
                    }
                    break;
            }
            return true;
        };

        playerView.setOnTouchListener(swipeTouchListener);
        controlsOverlay.setOnTouchListener(swipeTouchListener);
    }

    private void adjustBrightness(float delta) {
        currentBrightness = Math.max(0.01f, Math.min(1.0f, currentBrightness + delta));
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = currentBrightness;
        getWindow().setAttributes(lp);
        int pct = Math.round(currentBrightness * 100f);
        showVerticalSliderHud(true, pct);
    }

    private void adjustVolume(float delta) {
        if (audioManager == null) return;
        floatVolume = Math.max(0f, Math.min(1.0f, floatVolume + delta));
        int targetVol = Math.round(floatVolume * maxVolume);
        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, targetVol, 0);
        int pct = Math.round(floatVolume * 100f);
        showVerticalSliderHud(false, pct);
    }

    private void showVerticalSliderHud(boolean isBrightness, int percent) {
        handler.removeCallbacks(hideSliderHudRunnable);
        verticalSliderContainer.animate().cancel();
        verticalSliderContainer.setAlpha(1f);

        FrameLayout.LayoutParams containerParams =
            (FrameLayout.LayoutParams) verticalSliderContainer.getLayoutParams();
        containerParams.gravity = Gravity.CENTER_VERTICAL | (isBrightness ? Gravity.START : Gravity.END);
        verticalSliderContainer.setLayoutParams(containerParams);

        txtSliderIcon.setText(isBrightness ? "☀" : (percent == 0 ? "🔇" : "🔊"));
        txtSliderPercent.setText(String.format(Locale.US, "%d%%", percent));

        int trackHeight = sliderTrack.getHeight();
        if (trackHeight <= 0) {
            trackHeight = Math.round(130f * getResources().getDisplayMetrics().density);
        }
        ViewGroup.LayoutParams fillParams = sliderFill.getLayoutParams();
        fillParams.height = Math.max(0, Math.round((trackHeight * percent) / 100f));
        sliderFill.setLayoutParams(fillParams);

        verticalSliderContainer.setVisibility(View.VISIBLE);
    }

    private void showUnlockButtonTemporarily() {
        handler.removeCallbacks(hideUnlockBtnRunnable);
        btnUnlockScreen.animate().cancel();
        btnUnlockScreen.setAlpha(1f);
        btnUnlockScreen.setVisibility(View.VISIBLE);
        handler.postDelayed(hideUnlockBtnRunnable, 3000L);
    }

    private void animateTap(View view) {
        view.animate().scaleX(0.88f).scaleY(0.88f).setDuration(80)
            .withEndAction(() -> view.animate().scaleX(1f).scaleY(1f).setDuration(80).start())
            .start();
    }

    @OptIn(markerClass = UnstableApi.class)
    private void applyPreferredAudioTrack() {
        if (player == null || defaultAudioPref == null || defaultAudioPref.isEmpty()) return;
        String lower = defaultAudioPref.toLowerCase(Locale.US);
        String targetLang = lower.contains("japanese") ? "jpn" : (lower.contains("english") ? "eng" : "");
        if (targetLang.isEmpty()) return;

        Tracks tracks = player.getCurrentTracks();
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < group.length; i++) {
                Format fmt = group.getTrackFormat(i);
                String lang = fmt.language != null ? fmt.language.toLowerCase(Locale.US) : "";
                if (lang.startsWith(targetLang.substring(0, 2))) {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), i))
                        .build();
                    player.setTrackSelectionParameters(params);
                    return;
                }
            }
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private void showTrackSelectorDialog(int trackType, String dialogTitle, boolean allowDisable) {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();
        List<String> labels = new ArrayList<>();
        List<TrackGroup> groups = new ArrayList<>();
        List<Integer> trackIndices = new ArrayList<>();
        int checkedIndex = -1;

        if (allowDisable) {
            labels.add("Off");
            groups.add(null);
            trackIndices.add(-1);
        }

        int trackCounter = 1;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != trackType) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                Format fmt = group.getTrackFormat(i);
                String lang = fmt.language != null ? new Locale(fmt.language).getDisplayLanguage() : "Unknown";
                String label = fmt.label != null && !fmt.label.isEmpty() ? fmt.label : lang;
                String codec = fmt.sampleMimeType != null
                    ? fmt.sampleMimeType.replace("audio/", "").replace("application/", "").toUpperCase(Locale.US)
                    : "";
                String entry = String.format(Locale.US, "Track %d • %s%s",
                    trackCounter++,
                    label,
                    codec.isEmpty() ? "" : " (" + codec + ")"
                );
                if (group.isTrackSelected(i)) {
                    checkedIndex = labels.size();
                }
                labels.add(entry);
                groups.add(group.getMediaTrackGroup());
                trackIndices.add(i);
            }
        }

        if (allowDisable && checkedIndex == -1) {
            checkedIndex = 0;
        }

        if (labels.isEmpty()) {
            Toast.makeText(this, "No tracks available for this stream", Toast.LENGTH_SHORT).show();
            scheduleAutoHide();
            return;
        }

        new AlertDialog.Builder(this)
            .setTitle(dialogTitle)
            .setSingleChoiceItems(labels.toArray(new String[0]), checkedIndex, (dialog, which) -> {
                TrackGroup chosenGroup = groups.get(which);
                int chosenTrack = trackIndices.get(which);
                TrackSelectionParameters.Builder builder = player.getTrackSelectionParameters().buildUpon();
                if (chosenGroup == null) {
                    builder.setTrackTypeDisabled(trackType, true);
                } else {
                    builder.setTrackTypeDisabled(trackType, false);
                    builder.setOverrideForType(new TrackSelectionOverride(chosenGroup, chosenTrack));
                }
                player.setTrackSelectionParameters(builder.build());
                dialog.dismiss();
                scheduleAutoHide();
            })
            .setOnCancelListener(d -> scheduleAutoHide())
            .show();
    }

    private void updateProgressUi() {
        if (player == null || isDraggingSeekBar) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        if (pos > 0) {
            lastKnownPositionMs = pos;
        }
        long dur = player.getDuration();
        txtCurrentTime.setText(formatTime(pos));
        if (dur != C.TIME_UNSET && dur > 0) {
            long remaining = Math.max(0L, dur - pos);
            txtDuration.setText(String.format(Locale.US, "-%s / %s", formatTime(remaining), formatTime(dur)));
            int progress = (int) Math.min(1000L, Math.max(0L, (pos * 1000L) / dur));
            seekBar.setProgress(progress);
        }
    }

    private void toggleControls() {
        setControlsVisible(!controlsVisible);
    }

    private void setControlsVisible(boolean visible) {
        controlsVisible = visible;
        controlsOverlay.animate().cancel();
        if (visible) {
            controlsOverlay.setAlpha(0f);
            controlsOverlay.setVisibility(View.VISIBLE);
            controlsOverlay.animate().alpha(1f).setDuration(180).start();
            scheduleAutoHide();
        } else {
            controlsOverlay.animate().alpha(0f).setDuration(180)
                .withEndAction(() -> controlsOverlay.setVisibility(View.GONE)).start();
            handler.removeCallbacks(hideControlsRunnable);
        }
    }

    private void scheduleAutoHide() {
        handler.removeCallbacks(hideControlsRunnable);
        if (player != null && player.isPlaying()) {
            handler.postDelayed(hideControlsRunnable, HUD_AUTO_HIDE_MS);
        }
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.hide(WindowInsetsCompat.Type.systemBars());
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
        }
    }

    private String formatSpeedLabel(float speed) {
        if (Math.abs(speed - Math.round(speed)) < 0.01f) {
            return String.format(Locale.US, "%dx", Math.round(speed));
        }
        return String.format(Locale.US, "%sx", speed);
    }

    private String formatTime(long ms) {
        long totalSec = ms / 1000L;
        long hours = totalSec / 3600L;
        long mins = (totalSec % 3600L) / 60L;
        long secs = totalSec % 60L;
        if (hours > 0) {
            return String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs);
        }
        return String.format(Locale.US, "%02d:%02d", mins, secs);
    }

    private void showQualitySelectorDialog() {
        final String[] labels = new String[]{
            "Original (Direct Play)",
            "1080p (8 Mbps HLS)",
            "720p (4 Mbps HLS - Recommended)",
            "480p (1.5 Mbps HLS)"
        };
        final String[] keys = new String[]{"original", "1080p", "720p", "480p"};
        String current = btnQuality.getText() != null ? btnQuality.getText().toString().toLowerCase(Locale.US) : "original";
        int checked = 0;
        for (int i = 0; i < keys.length; i++) {
            if (current.contains(keys[i])) {
                checked = i;
                break;
            }
        }
        new AlertDialog.Builder(this)
            .setTitle("Stream Quality / Transcoding")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                dialog.dismiss();
                finishWithQualityChange(keys[which]);
            })
            .setOnCancelListener(d -> scheduleAutoHide())
            .show();
    }

    private void finishWithQualityChange(String newQuality) {
        long posSec = 0L;
        long durSec = 0L;
        if (player != null) {
            posSec = Math.max(0L, player.getCurrentPosition() / 1000L);
            long dur = player.getDuration();
            if (dur != C.TIME_UNSET && dur > 0) {
                durSec = dur / 1000L;
            }
        }
        Intent result = new Intent();
        result.putExtra("positionSec", posSec);
        result.putExtra("durationSec", durSec);
        result.putExtra("completed", false);
        result.putExtra("action", "quality");
        result.putExtra("newQuality", newQuality);
        setResult(RESULT_OK, result);
        finish();
    }

    private void finishWithResult(String action, String errorMessage) {
        long posSec = 0L;
        long durSec = 0L;
        if (player != null) {
            posSec = Math.max(0L, player.getCurrentPosition() / 1000L);
            long dur = player.getDuration();
            if (dur != C.TIME_UNSET && dur > 0) {
                durSec = dur / 1000L;
            }
        }
        Intent result = new Intent();
        result.putExtra("positionSec", posSec);
        result.putExtra("durationSec", durSec);
        result.putExtra("completed", "ended".equals(action) || "next".equals(action));
        result.putExtra("action", action);
        if (errorMessage != null) {
            result.putExtra("errorMessage", errorMessage);
        }
        setResult(RESULT_OK, result);
        finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (player != null && player.isPlaying()) {
            player.pause();
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(progressUpdateRunnable);
        handler.removeCallbacks(hideControlsRunnable);
        handler.removeCallbacks(hideUnlockBtnRunnable);
        handler.removeCallbacks(hideSliderHudRunnable);
        if (pendingRetryRunnable != null) {
            handler.removeCallbacks(pendingRetryRunnable);
        }
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
