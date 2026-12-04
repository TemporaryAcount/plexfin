package com.rashidi.plexfin;

import android.app.Activity;
import android.content.Intent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing stream url");
            return;
        }

        Intent intent = new Intent(getContext(), PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_URL, url);
        intent.putExtra(PlayerActivity.EXTRA_AUTH_HEADER, call.getString("authHeader", ""));
        intent.putExtra(PlayerActivity.EXTRA_TITLE, call.getString("title", ""));
        intent.putExtra(PlayerActivity.EXTRA_SUBTITLE, call.getString("subtitle", ""));
        intent.putExtra(PlayerActivity.EXTRA_CODEC_BADGE, call.getString("codecBadge", ""));
        intent.putExtra(PlayerActivity.EXTRA_QUALITY_LABEL, call.getString("qualityLabel", "Original"));
        intent.putExtra(PlayerActivity.EXTRA_START_POSITION_SEC, (long) call.getInt("startPositionSec", 0));
        Double rate = call.getDouble("playbackRate", 1.0);
        intent.putExtra(PlayerActivity.EXTRA_PLAYBACK_RATE, rate != null ? rate.floatValue() : 1.0f);
        intent.putExtra(PlayerActivity.EXTRA_DEFAULT_AUDIO, call.getString("defaultAudio", ""));
        intent.putExtra(PlayerActivity.EXTRA_HAS_NEXT_EPISODE, Boolean.TRUE.equals(call.getBoolean("hasNextEpisode", false)));
        intent.putExtra(PlayerActivity.EXTRA_AUTO_NEXT, !Boolean.FALSE.equals(call.getBoolean("autoNext", true)));

        startActivityForResult(call, intent, "onPlayerResult");
    }

    @ActivityCallback
    private void onPlayerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Intent data = result.getData();
            ret.put("positionSec", data.getLongExtra("positionSec", 0L));
            ret.put("durationSec", data.getLongExtra("durationSec", 0L));
            ret.put("completed", data.getBooleanExtra("completed", false));
            ret.put("action", data.getStringExtra("action") != null ? data.getStringExtra("action") : "close");
            String newQuality = data.getStringExtra("newQuality");
            if (newQuality != null) {
                ret.put("newQuality", newQuality);
            }
            String err = data.getStringExtra("errorMessage");
            if (err != null) {
                ret.put("errorMessage", err);
            }
        } else {
            ret.put("positionSec", 0L);
            ret.put("durationSec", 0L);
            ret.put("completed", false);
            ret.put("action", "close");
        }
        call.resolve(ret);
    }
}
