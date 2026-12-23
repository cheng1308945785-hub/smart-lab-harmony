#ifndef HARDWARE_PIN_MAP_H
#define HARDWARE_PIN_MAP_H

/* HiHope Pegasus Hi3861V100 verified ENV + OLED + fly-wired RGB/PIR map.
 * Keep GPIO_09/10/11/12 high-impedance inputs at boot until board profile
 * detection is complete. Never stack conflicting daughterboards. */
#define PIN_I2C0_SDA_GPIO       13 /* AHT20 0x38 and SSD1306 0x3C */
#define PIN_I2C0_SCL_GPIO       14
#define PIN_BUZZER_PWM0_GPIO     9 /* ENV board */
#define PIN_MQ2_ADC5_GPIO       11 /* ENV board */
#define PIN_PIR_GPIO             7 /* fly-wire from colorful board */
#define PIN_RGB_RED_PWM1_GPIO   10
#define PIN_RGB_BLUE_PWM3_GPIO  12
#define PIN_LIGHT_ADC2_GPIO      5 /* optional fly-wire */

#endif
