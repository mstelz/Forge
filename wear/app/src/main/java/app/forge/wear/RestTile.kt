package app.forge.wear

import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.*
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService

class RestTile : TileService() {
    override fun onTileRequest(requestParams: RequestBuilders.TileRequest) =
        CallbackToFutureAdapter.getFuture<TileBuilders.Tile> { result ->
            val activity = ActionBuilders.AndroidActivity.Builder()
                .setPackageName(packageName).setClassName(MainActivity::class.java.name).build()
            val open = ModifiersBuilders.Clickable.Builder().setId("timer")
                .setOnClick(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity).build()).build()
            val text = LayoutElementBuilders.Text.Builder().setText("Forge  •  Rest timer")
                .setFontStyle(LayoutElementBuilders.FontStyle.Builder().setSize(DimensionBuilders.sp(16f))
                    .setColor(ColorBuilders.argb(AMBER)).build()).build()
            val root = LayoutElementBuilders.Box.Builder().setWidth(DimensionBuilders.expand())
                .setHeight(DimensionBuilders.expand()).addContent(text)
                .setModifiers(ModifiersBuilders.Modifiers.Builder().setClickable(open).build()).build()
            result.set(TileBuilders.Tile.Builder().setResourcesVersion("1")
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(root)).build())
            "Rest tile"
        }

    override fun onTileResourcesRequest(requestParams: RequestBuilders.ResourcesRequest) =
        CallbackToFutureAdapter.getFuture<ResourceBuilders.Resources> { result ->
            result.set(ResourceBuilders.Resources.Builder().setVersion("1").build())
            "Rest resources"
        }
}
