package app.headlamps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationGroupingTest {
    private fun item(
        id: Int,
        title: String? = "Alert $id",
        text: String? = "Body $id",
        postTime: Long = id.toLong() * 1000L,
        groupKey: String? = NotificationGrouping.GROUP_KEY,
        isGroupSummary: Boolean = false,
    ) = ActiveNotificationItem(
        id = id,
        tag = "tag-$id",
        groupKey = groupKey,
        isGroupSummary = isGroupSummary,
        title = title,
        text = text,
        postTime = postTime,
    )

    @Test
    fun cancelsSummaryWhenNoNotificationsAreActive() {
        assertEquals(GroupSummaryAction.Cancel, NotificationGrouping.planSummary(emptyList()))
    }

    @Test
    fun cancelsSummaryWhenOnlyOneChildIsActive() {
        val active = listOf(
            item(id = 1),
            item(id = NotificationGrouping.SUMMARY_ID, isGroupSummary = true),
            item(id = 99, groupKey = "other_group"),
        )
        assertEquals(GroupSummaryAction.Cancel, NotificationGrouping.planSummary(active))
    }

    @Test
    fun postsSummaryWithNewestFirstWhenTwoChildrenAreActive() {
        val active = listOf(
            item(id = 1, title = "CPU high", text = "worker-1", postTime = 100L),
            item(id = 2, title = "Disk full", text = "worker-2", postTime = 200L),
        )
        val action = NotificationGrouping.planSummary(active)
        assertTrue(action is GroupSummaryAction.Post)
        val post = action as GroupSummaryAction.Post
        assertEquals(2, post.count)
        assertEquals("2 Headlamp notifications", post.title)
        assertEquals(
            listOf("Disk full: worker-2", "CPU high: worker-1"),
            post.lines,
        )
    }

    @Test
    fun capsInboxLinesAtFiveForSixActiveChildren() {
        val active = (1..6).map { i ->
            item(id = i, title = "Alert $i", text = null, postTime = i.toLong() * 10L)
        }
        val post = NotificationGrouping.planSummary(active) as GroupSummaryAction.Post
        assertEquals(6, post.count)
        assertEquals("6 Headlamp notifications", post.title)
        assertEquals(
            listOf("Alert 6", "Alert 5", "Alert 4", "Alert 3", "Alert 2"),
            post.lines,
        )
    }

    @Test
    fun ignoresExistingSummaryAndOtherGroupsWhenCounting() {
        val active = listOf(
            item(id = 1, title = "Alert 1", text = "", postTime = 10L),
            item(id = 2, title = "", text = "Body only", postTime = 20L),
            item(id = NotificationGrouping.SUMMARY_ID, title = "Old summary", postTime = 999L, isGroupSummary = true),
            item(id = 50, title = "Unrelated", groupKey = null, postTime = 500L),
        )
        val post = NotificationGrouping.planSummary(active) as GroupSummaryAction.Post
        assertEquals(2, post.count)
        assertEquals("2 Headlamp notifications", post.title)
        assertEquals(listOf("Body only", "Alert 1"), post.lines)
    }
}
