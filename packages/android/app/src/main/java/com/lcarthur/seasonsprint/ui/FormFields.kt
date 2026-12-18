package com.lcarthur.seasonsprint.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.lcarthur.seasonsprint.domain.DateKey
import com.lcarthur.seasonsprint.domain.fansBadgesFor
import com.lcarthur.seasonsprint.domain.fansTotal
import com.lcarthur.seasonsprint.domain.worldTourFansThresholds

/** A read-only field that shows the selected day and opens a date picker when tapped. */
@Composable
fun DateField(label: String, dateMillis: Long, onClick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, scheme.onSurfaceVariant),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = scheme.onSurface),
    ) {
        Text("$label: ${DateKey.dayStringFromUtcMillis(dateMillis)}")
    }
}

/** Numeric win-points input (digits only). */
@Composable
fun WinPointsField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String = "Win points",
    modifier: Modifier = Modifier.fillMaxWidth(),
) {
    val scheme = MaterialTheme.colorScheme
    OutlinedTextField(
        value = value,
        onValueChange = { input -> onValueChange(input.filter { it.isDigit() }) },
        label = { Text(label) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier,
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = scheme.primary,
            unfocusedBorderColor = scheme.onSurfaceVariant,
            focusedLabelColor = scheme.primary,
            unfocusedLabelColor = scheme.onSurfaceVariant,
            focusedTextColor = scheme.onSurface,
            unfocusedTextColor = scheme.onSurface,
            cursorColor = scheme.primary,
        ),
    )
}

/**
 * World Tour fans (Season 12+): the in-game "X / Y" — fans in the current badge / fans it
 * needs. Callers turn the pair into a season total with domain.fansTotal.
 */
@Composable
fun FansReadoutField(
    inRank: String,
    onInRankChange: (String) -> Unit,
    required: String,
    onRequiredChange: (String) -> Unit,
    label: String = "Fans",
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WinPointsField(inRank, onInRankChange, label = label, modifier = Modifier.weight(1f))
        Text("/", color = MaterialTheme.colorScheme.onSurfaceVariant)
        WinPointsField(required, onRequiredChange, label = "Needed", modifier = Modifier.weight(1f))
    }
}

/**
 * Badge picker for fans entry. From Gold 2 up every badge needs 24,000, so "X / 24,000"
 * doesn't say which badge you're on; shows only when [required] is ambiguous.
 */
@Composable
fun FansBadgeField(required: String, badge: Int?, onBadgeChange: (Int?) -> Unit) {
    val choices = required.trim().toIntOrNull()?.let { fansBadgesFor(it) }.orEmpty()
    if (choices.size <= 1) return
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
            Text(badge?.let { worldTourFansThresholds[it - 1].badge } ?: "Pick your badge")
            Spacer(Modifier.width(4.dp))
            Icon(Icons.Filled.ExpandMore, contentDescription = null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { n ->
                DropdownMenuItem(
                    text = { Text(worldTourFansThresholds[n - 1].badge) },
                    onClick = { onBadgeChange(n); expanded = false },
                )
            }
        }
    }
}

/** Season-total fans from the entry fields; [badge] is used only when [required] is ambiguous. */
fun fansTotalFromFields(inRank: String, required: String, badge: Int?): Int? {
    val x = inRank.trim().toIntOrNull() ?: return null
    val y = required.trim().toIntOrNull() ?: return null
    return fansTotal(x, y, if (fansBadgesFor(y).size > 1) badge else null)
}

/** Material3 date-picker dialog returning the selected UTC-midnight millis. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DatePickerModal(initialMillis: Long, onConfirm: (Long?) -> Unit, onDismiss: () -> Unit) {
    val state = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = { onConfirm(state.selectedDateMillis) }) { Text("OK") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) {
        DatePicker(state = state)
    }
}
